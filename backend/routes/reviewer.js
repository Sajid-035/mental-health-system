const express = require('express');
const router = express.Router();
const { collections } = require('../config/firebase');
const { verifyToken, isReviewer } = require('../middleware/auth');
const { decrypt, anonymizeForReview } = require('../middleware/encryption');
const escalation = require('../services/escalation');

// Get pending review queue (reviewers only)
router.get('/queue', verifyToken, isReviewer, async (req, res) => {
    try {
        const { status = 'pending', priority, limit = 20 } = req.query;

        let query = collections.reviewerQueue
            .where('status', '==', status)
            .orderBy('createdAt', 'desc');

        if (priority) {
            query = query.where('priority', '==', priority);
        }

        const snapshot = await query.limit(parseInt(limit)).get();

        const reviews = snapshot.docs.map(doc => {
            const data = doc.data();
            return {
                id: doc.id,
                anonymousId: data.anonymousId,
                riskScore: data.riskScore,
                confidence: data.confidence,
                escalationTier: data.escalationTier,
                priority: data.priority,
                createdAt: data.createdAt,
                expiresAt: data.expiresAt,
            };
        });

        res.json({
            success: true,
            data: {
                reviews,
                total: reviews.length,
            },
        });
    } catch (error) {
        console.error('Get queue error:', error);
        res.status(500).json({ success: false, error: 'Failed to get review queue' });
    }
});

// Get review details (reviewers only)
router.get('/queue/:reviewId', verifyToken, isReviewer, async (req, res) => {
    try {
        const { reviewId } = req.params;

        const reviewDoc = await collections.reviewerQueue.doc(reviewId).get();

        if (!reviewDoc.exists) {
            return res.status(404).json({ success: false, error: 'Review not found' });
        }

        const reviewData = reviewDoc.data();

        // Get explainability details (anonymized)
        const explainability = reviewData.explainability || {};

        // Get session history (anonymized, no raw content)
        const sessionId = reviewData.sessionId;
        const messagesSnapshot = await collections.messages
            .where('sessionId', '==', sessionId)
            .orderBy('timestamp', 'desc')
            .limit(20)
            .get();

        const messageTimeline = messagesSnapshot.docs.map(doc => {
            const data = doc.data();
            return {
                timestamp: data.timestamp,
                isUser: data.isUser,
                modality: data.modality || 'text',
                riskIndicators: data.analysis?.textRiskScore?.factors || [],
            };
        });

        // Get risk score history
        const riskSnapshot = await collections.riskScores
            .where('sessionId', '==', sessionId)
            .orderBy('timestamp', 'desc')
            .limit(10)
            .get();

        const riskHistory = riskSnapshot.docs.map(doc => {
            const data = doc.data();
            return {
                timestamp: data.timestamp,
                score: data.fusedScore,
                signalCount: data.signalCount,
                tier: data.escalation?.tier,
            };
        });

        res.json({
            success: true,
            data: {
                review: {
                    id: reviewId,
                    anonymousId: reviewData.anonymousId,
                    riskScore: reviewData.riskScore,
                    confidence: reviewData.confidence,
                    escalationTier: reviewData.escalationTier,
                    priority: reviewData.priority,
                    status: reviewData.status,
                    pendingAction: reviewData.pendingAction,
                    createdAt: reviewData.createdAt,
                },
                explainability: {
                    overallRisk: explainability.overallRisk,
                    riskLevel: explainability.riskLevel,
                    contributingFactors: explainability.contributingFactors,
                    signalBreakdown: explainability.signalBreakdown,
                    temporalAnalysis: explainability.temporalAnalysis,
                    escalationRationale: explainability.escalationRationale,
                },
                messageTimeline,
                riskHistory,
            },
        });
    } catch (error) {
        console.error('Get review details error:', error);
        res.status(500).json({ success: false, error: 'Failed to get review details' });
    }
});

// Submit review decision (reviewers only)
router.post('/queue/:reviewId/decision', verifyToken, isReviewer, async (req, res) => {
    try {
        const { reviewId } = req.params;
        const { decision, notes, escalateTo } = req.body;

        if (!['approved', 'rejected', 'escalate', 'monitor'].includes(decision)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid decision. Must be: approved, rejected, escalate, or monitor'
            });
        }

        const reviewDoc = await collections.reviewerQueue.doc(reviewId).get();

        if (!reviewDoc.exists) {
            return res.status(404).json({ success: false, error: 'Review not found' });
        }

        const reviewData = reviewDoc.data();

        if (reviewData.status !== 'pending') {
            return res.status(400).json({
                success: false,
                error: 'Review has already been processed'
            });
        }

        // Process decision
        const result = await escalation.processReviewerDecision(
            reviewId,
            req.user.uid,
            decision,
            notes
        );

        // If approved and there's a pending action, execute it
        if (decision === 'approved' && reviewData.pendingAction) {
            // The escalation service will handle the appropriate tier
        }

        // If escalating to higher tier
        if (decision === 'escalate' && escalateTo) {
            await collections.reviewerQueue.doc(reviewId).update({
                escalationTier: escalateTo,
                priority: 'high',
                reEscalatedAt: new Date(),
                reEscalatedBy: req.user.uid,
            });
        }

        // Log decision
        await collections.auditLogs.add({
            action: 'reviewer_decision',
            reviewId,
            reviewerId: req.user.uid,
            decision,
            escalateTo: escalateTo || null,
            timestamp: new Date(),
        });

        res.json({
            success: true,
            message: `Review ${decision}`,
            data: result,
        });
    } catch (error) {
        console.error('Submit decision error:', error);
        res.status(500).json({ success: false, error: 'Failed to submit decision' });
    }
});

// Get reviewer stats (reviewers only)
router.get('/stats', verifyToken, isReviewer, async (req, res) => {
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Get queue stats
        const pendingSnapshot = await collections.reviewerQueue
            .where('status', '==', 'pending')
            .get();

        const highPrioritySnapshot = await collections.reviewerQueue
            .where('status', '==', 'pending')
            .where('priority', '==', 'high')
            .get();

        // Get reviewer's recent decisions
        const myDecisionsSnapshot = await collections.auditLogs
            .where('action', '==', 'reviewer_decision')
            .where('reviewerId', '==', req.user.uid)
            .where('timestamp', '>=', today)
            .get();

        res.json({
            success: true,
            data: {
                queue: {
                    pending: pendingSnapshot.size,
                    highPriority: highPrioritySnapshot.size,
                },
                myStats: {
                    reviewsToday: myDecisionsSnapshot.size,
                },
            },
        });
    } catch (error) {
        console.error('Get stats error:', error);
        res.status(500).json({ success: false, error: 'Failed to get stats' });
    }
});

// Get escalation history for a user (reviewers only, anonymized)
router.get('/user/:anonymousId/history', verifyToken, isReviewer, async (req, res) => {
    try {
        const { anonymousId } = req.params;
        const { days = 30 } = req.query;

        const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

        // Find reviews for this anonymous ID
        const reviewsSnapshot = await collections.reviewerQueue
            .where('anonymousId', '==', anonymousId)
            .where('createdAt', '>=', windowStart)
            .orderBy('createdAt', 'desc')
            .get();

        const history = reviewsSnapshot.docs.map(doc => {
            const data = doc.data();
            return {
                id: doc.id,
                riskScore: data.riskScore,
                escalationTier: data.escalationTier,
                status: data.status,
                createdAt: data.createdAt,
                reviewedAt: data.reviewedAt,
            };
        });

        res.json({
            success: true,
            data: {
                anonymousId,
                reviewCount: history.length,
                history,
            },
        });
    } catch (error) {
        console.error('Get user history error:', error);
        res.status(500).json({ success: false, error: 'Failed to get user history' });
    }
});

module.exports = router;
