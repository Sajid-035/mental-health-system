const express = require('express');
const router = express.Router();
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { collections } = require('../config/firebase');
const { verifyToken } = require('../middleware/auth');
const { encrypt } = require('../middleware/encryption');
const textAnalysis = require('../services/textAnalysis');
const voiceAnalysis = require('../services/voiceAnalysis');
const facialAnalysis = require('../services/facialAnalysis');
const riskScoring = require('../services/riskScoring');
const escalation = require('../services/escalation');

// Configure multer for file uploads
const storage = multer.memoryStorage();
const upload = multer({
    storage,
    limits: {
        fileSize: 50 * 1024 * 1024, // 50MB max
    },
});

// Create new session
router.post('/create', verifyToken, async (req, res) => {
    try {
        const { modality = 'text' } = req.body;
        const sessionId = uuidv4();

        // Get user consent settings
        const userDoc = await collections.users.doc(req.user.uid).get();
        if (!userDoc.exists) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        const userData = userDoc.data();
        const consent = userData.consent;

        // Validate modality against consent
        if (modality === 'voice' && !consent.voiceAnalysis) {
            return res.status(403).json({
                success: false,
                error: 'Voice analysis not enabled in consent settings'
            });
        }
        if (modality === 'video' && !consent.videoAnalysis) {
            return res.status(403).json({
                success: false,
                error: 'Video analysis not enabled in consent settings'
            });
        }

        // Create session document
        const sessionData = {
            sessionId,
            userId: req.user.uid,
            modality,
            status: 'active',
            messageCount: 0,
            riskScores: [],
            startedAt: new Date(),
            lastActivity: new Date(),
            expiresAt: new Date(Date.now() + (consent.dataRetention || 35) * 24 * 60 * 60 * 1000),
        };

        await collections.sessions.doc(sessionId).set(sessionData);

        // Update user session count
        await collections.users.doc(req.user.uid).update({
            sessionCount: (userData.sessionCount || 0) + 1,
            lastActive: new Date(),
        });

        res.status(201).json({
            success: true,
            data: {
                sessionId,
                modality,
                expiresAt: sessionData.expiresAt,
            },
        });
    } catch (error) {
        console.error('Create session error:', error);
        res.status(500).json({ success: false, error: 'Failed to create session' });
    }
});

// Send text message
router.post('/:sessionId/message', verifyToken, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { content } = req.body;

        if (!content || typeof content !== 'string') {
            return res.status(400).json({ success: false, error: 'Message content required' });
        }

        // Verify session ownership
        const sessionDoc = await collections.sessions.doc(sessionId).get();
        if (!sessionDoc.exists || sessionDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }

        const sessionData = sessionDoc.data();
        if (sessionData.status !== 'active') {
            return res.status(400).json({ success: false, error: 'Session is not active' });
        }

        // Get conversation history for context
        const historySnapshot = await collections.messages
            .where('sessionId', '==', sessionId)
            .orderBy('timestamp', 'desc')
            .limit(10)
            .get();

        const conversationHistory = historySnapshot.docs
            .map(doc => doc.data())
            .reverse();

        // Analyze message
        const analysis = await textAnalysis.analyzeMessage(content, conversationHistory);

        // Generate AI response
        const responseResult = await textAnalysis.generateResponse(
            content,
            analysis.context,
            {}
        );

        // Create message document
        const messageId = uuidv4();
        const messageData = {
            messageId,
            sessionId,
            userId: req.user.uid,
            content: encrypt(content), // Encrypted storage
            isUser: true,
            analysis: {
                sentiment: analysis.sentiment,
                textRiskScore: analysis.textRiskScore,
            },
            timestamp: new Date(),
            expiresAt: sessionData.expiresAt,
        };

        await collections.messages.doc(messageId).set(messageData);

        // Store AI response
        const responseId = uuidv4();
        await collections.messages.doc(responseId).set({
            messageId: responseId,
            sessionId,
            userId: req.user.uid,
            content: encrypt(responseResult.response),
            isUser: false,
            timestamp: new Date(),
            expiresAt: sessionData.expiresAt,
        });

        // Assess risk
        const riskAssessment = await riskScoring.assessRisk(
            req.user.uid,
            sessionId,
            analysis,
            null, // No voice analysis for text message
            null  // No facial analysis for text message
        );

        // Handle escalation if needed
        let escalationResponse = null;
        if (riskAssessment.escalation.tier >= 1) {
            escalationResponse = await escalation.handleEscalation(
                req.user.uid,
                sessionId,
                riskAssessment
            );
        }

        // Update session
        await collections.sessions.doc(sessionId).update({
            messageCount: (sessionData.messageCount || 0) + 1,
            lastActivity: new Date(),
            lastRiskScore: riskAssessment.fusedScore,
        });

        res.json({
            success: true,
            data: {
                messageId,
                response: responseResult.response,
                riskLevel: riskAssessment.escalation.name,
                escalation: escalationResponse,
            },
        });
    } catch (error) {
        console.error('Message error:', error);
        res.status(500).json({ success: false, error: 'Failed to process message' });
    }
});

// Upload and analyze audio
router.post('/:sessionId/audio', verifyToken, upload.single('audio'), async (req, res) => {
    try {
        const { sessionId } = req.params;

        if (!req.file) {
            return res.status(400).json({ success: false, error: 'Audio file required' });
        }

        // Verify session and consent
        const sessionDoc = await collections.sessions.doc(sessionId).get();
        if (!sessionDoc.exists || sessionDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }

        const userDoc = await collections.users.doc(req.user.uid).get();
        if (!userDoc.data().consent.voiceAnalysis) {
            return res.status(403).json({
                success: false,
                error: 'Voice analysis not enabled'
            });
        }

        // Store audio temporarily
        const storageResult = await voiceAnalysis.storeAudioTemporarily(
            req.file.buffer,
            req.user.uid,
            sessionId
        );

        // Analyze audio
        const audioAnalysis = await voiceAnalysis.analyzeAudio(req.file.buffer, {
            encoding: 'WEBM_OPUS',
            sampleRate: 48000,
        });

        // If we have transcription, also analyze the text
        let textAnalysisResult = null;
        if (audioAnalysis.transcription) {
            textAnalysisResult = await textAnalysis.analyzeMessage(audioAnalysis.transcription, []);

            // Generate AI response for the transcribed text
            const responseResult = await textAnalysis.generateResponse(
                audioAnalysis.transcription,
                textAnalysisResult.context,
                {}
            );

            // Store transcription and response as messages
            const messageId = uuidv4();
            await collections.messages.doc(messageId).set({
                messageId,
                sessionId,
                userId: req.user.uid,
                content: encrypt(audioAnalysis.transcription),
                isUser: true,
                modality: 'voice',
                audioPath: storageResult.path,
                timestamp: new Date(),
                expiresAt: sessionDoc.data().expiresAt,
            });

            audioAnalysis.response = responseResult.response;
        }

        // Assess risk with multimodal signals
        const riskAssessment = await riskScoring.assessRisk(
            req.user.uid,
            sessionId,
            textAnalysisResult,
            audioAnalysis,
            null // No facial analysis
        );

        // Handle escalation
        let escalationResponse = null;
        if (riskAssessment.escalation.tier >= 1) {
            escalationResponse = await escalation.handleEscalation(
                req.user.uid,
                sessionId,
                riskAssessment
            );
        }

        // Update session
        await collections.sessions.doc(sessionId).update({
            messageCount: (sessionDoc.data().messageCount || 0) + 1,
            lastActivity: new Date(),
            lastRiskScore: riskAssessment.fusedScore,
        });

        res.json({
            success: true,
            data: {
                transcription: audioAnalysis.transcription,
                response: audioAnalysis.response,
                voiceFeatures: {
                    speechRate: audioAnalysis.voiceFeatures?.speech?.rate,
                    energyLevel: audioAnalysis.voiceFeatures?.energy?.mean,
                    emotionIndicators: audioAnalysis.cryingAnalysis?.indicators,
                },
                riskLevel: riskAssessment.escalation.name,
                escalation: escalationResponse,
            },
        });
    } catch (error) {
        console.error('Audio analysis error:', error);
        res.status(500).json({ success: false, error: 'Failed to process audio' });
    }
});

// Upload and analyze video
router.post('/:sessionId/video', verifyToken, upload.single('video'), async (req, res) => {
    try {
        const { sessionId } = req.params;

        if (!req.file) {
            return res.status(400).json({ success: false, error: 'Video file required' });
        }

        // Verify session and consent
        const sessionDoc = await collections.sessions.doc(sessionId).get();
        if (!sessionDoc.exists || sessionDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }

        const userDoc = await collections.users.doc(req.user.uid).get();
        if (!userDoc.data().consent.videoAnalysis) {
            return res.status(403).json({
                success: false,
                error: 'Video analysis not enabled'
            });
        }

        // Store video temporarily
        const storageResult = await facialAnalysis.storeVideoTemporarily(
            req.file.buffer,
            req.user.uid,
            sessionId
        );

        if (!storageResult.success) {
            return res.status(500).json({
                success: false,
                error: 'Failed to store video'
            });
        }

        // Analyze video
        const videoAnalysis = await facialAnalysis.analyzeFacialExpressions(storageResult.signedUrl);

        // Store analysis results
        await collections.mediaFeatures.add({
            sessionId,
            userId: req.user.uid,
            type: 'video',
            features: videoAnalysis.emotionSummary,
            riskScore: videoAnalysis.facialRiskScore,
            timestamp: new Date(),
            expiresAt: sessionDoc.data().expiresAt,
        });

        // Assess risk (video-only for this endpoint)
        const riskAssessment = await riskScoring.assessRisk(
            req.user.uid,
            sessionId,
            null, // No text
            null, // No audio
            videoAnalysis
        );

        res.json({
            success: true,
            data: {
                facesDetected: videoAnalysis.facesDetected,
                dominantEmotion: videoAnalysis.emotionSummary?.dominantEmotion,
                distressLevel: videoAnalysis.emotionSummary?.distressPercentage,
                riskLevel: riskAssessment.escalation.name,
            },
        });
    } catch (error) {
        console.error('Video analysis error:', error);
        res.status(500).json({ success: false, error: 'Failed to process video' });
    }
});

// End session
router.post('/:sessionId/end', verifyToken, async (req, res) => {
    try {
        const { sessionId } = req.params;

        const sessionDoc = await collections.sessions.doc(sessionId).get();
        if (!sessionDoc.exists || sessionDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }

        await collections.sessions.doc(sessionId).update({
            status: 'ended',
            endedAt: new Date(),
        });

        res.json({
            success: true,
            message: 'Session ended',
            data: {
                sessionId,
                duration: Date.now() - sessionDoc.data().startedAt.toDate().getTime(),
                messageCount: sessionDoc.data().messageCount,
            },
        });
    } catch (error) {
        console.error('End session error:', error);
        res.status(500).json({ success: false, error: 'Failed to end session' });
    }
});

// Get session history
router.get('/:sessionId/history', verifyToken, async (req, res) => {
    try {
        const { sessionId } = req.params;

        const sessionDoc = await collections.sessions.doc(sessionId).get();
        if (!sessionDoc.exists || sessionDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }

        const messagesSnapshot = await collections.messages
            .where('sessionId', '==', sessionId)
            .orderBy('timestamp', 'asc')
            .get();

        const messages = messagesSnapshot.docs.map(doc => {
            const data = doc.data();
            return {
                messageId: data.messageId,
                isUser: data.isUser,
                timestamp: data.timestamp,
                modality: data.modality || 'text',
                // Content is encrypted, don't return raw
            };
        });

        res.json({
            success: true,
            data: {
                session: sessionDoc.data(),
                messageCount: messages.length,
                messages,
            },
        });
    } catch (error) {
        console.error('Get history error:', error);
        res.status(500).json({ success: false, error: 'Failed to get session history' });
    }
});

// Get user's risk timeline
router.get('/risk-timeline', verifyToken, async (req, res) => {
    try {
        const { days = 30 } = req.query;
        const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

        const scoresSnapshot = await collections.riskScores
            .where('userId', '==', req.user.uid)
            .where('timestamp', '>=', windowStart)
            .orderBy('timestamp', 'asc')
            .get();

        const timeline = scoresSnapshot.docs.map(doc => {
            const data = doc.data();
            return {
                date: data.timestamp.toDate().toISOString(),
                score: data.fusedScore,
                tier: data.escalation?.tier,
            };
        });

        res.json({
            success: true,
            data: {
                timeline,
                averageScore: timeline.length > 0
                    ? timeline.reduce((sum, t) => sum + t.score, 0) / timeline.length
                    : 0,
                trend: timeline.length >= 2
                    ? timeline[timeline.length - 1].score > timeline[0].score ? 'increasing' : 'decreasing'
                    : 'stable',
            },
        });
    } catch (error) {
        console.error('Risk timeline error:', error);
        res.status(500).json({ success: false, error: 'Failed to get risk timeline' });
    }
});

module.exports = router;
