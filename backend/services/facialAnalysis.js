// Facial Analysis Service
// Facial detection is handled client-side via face-api.js
// This service receives pre-processed emotion data from frontend

const localStorage = require('../utils/localStorage');

class FacialAnalysisService {
    constructor() {
        // Facial expression mapping to emotional states
        this.emotionMapping = {
            angry: { weight: 0.3, category: 'distress' },
            disgusted: { weight: 0.2, category: 'negative' },
            fearful: { weight: 0.4, category: 'distress' },
            happy: { weight: -0.3, category: 'positive' },
            neutral: { weight: 0, category: 'neutral' },
            sad: { weight: 0.5, category: 'distress' },
            surprised: { weight: 0.1, category: 'arousal' },
        };

        // Thresholds for concerning patterns
        this.thresholds = {
            prolongedSadness: 0.6, // 60% of frames showing sadness
            lowBlinkRate: 10, // blinks per minute (normal is 15-20)
            highBlinkRate: 30, // anxiety indicator
            gazeAversionThreshold: 0.4, // 40% time avoiding camera
        };
    }

    // Analyze emotions from frontend face-api.js data
    async analyzeFromFrontend(frontendData) {
        const {
            emotions = [],
            gazeData = [],
            blinkData = {},
            duration = 0
        } = frontendData;

        if (!emotions || emotions.length === 0) {
            return {
                success: true,
                facesDetected: false,
                facialRiskScore: { score: 0, confidence: 0, factors: [] },
                message: 'No faces detected',
            };
        }

        // Process emotion timeline
        const emotionTimeline = emotions.map((frame, index) => ({
            timestamp: frame.timestamp || index * 0.1,
            emotions: frame.expressions || {},
            dominantEmotion: this.getDominantEmotion(frame.expressions || {}),
        }));

        // Summarize emotions
        const summary = this.summarizeEmotions(emotionTimeline);

        // Detect tear indicators
        const tearIndicators = this.detectTearIndicators(summary, gazeData);

        // Calculate facial risk score
        const facialRiskScore = this.calculateFacialRiskScore(
            summary,
            tearIndicators,
            gazeData
        );

        return {
            success: true,
            facesDetected: true,
            emotionSummary: summary,
            tearIndicators,
            facialRiskScore,
            blinkAnalysis: this.analyzeBlinkRate(blinkData),
            timestamp: new Date().toISOString(),
        };
    }

    // Analyze blink rate for anxiety/dissociation detection
    analyzeBlinkRate(blinkData) {
        const { count = 0, duration = 60 } = blinkData;
        const blinksPerMinute = (count / duration) * 60;

        return {
            blinksPerMinute,
            lowBlinkRate: blinksPerMinute < this.thresholds.lowBlinkRate,
            highBlinkRate: blinksPerMinute > this.thresholds.highBlinkRate,
            indication: blinksPerMinute < this.thresholds.lowBlinkRate
                ? 'possible_dissociation'
                : blinksPerMinute > this.thresholds.highBlinkRate
                    ? 'possible_anxiety'
                    : 'normal',
        };
    }

    // Process face detection annotations
    processFaceAnnotations(annotations) {
        if (!annotations || annotations.length === 0) {
            return {
                success: true,
                facesDetected: false,
                analysis: null,
            };
        }

        const emotionTimeline = [];
        const blinkEvents = [];
        const gazeData = [];

        annotations.forEach((annotation, index) => {
            const tracks = annotation.tracks || [];

            tracks.forEach(track => {
                const timestampedObjects = track.timestampedObjects || [];

                timestampedObjects.forEach(obj => {
                    const timestamp = this.parseTimestamp(obj.timeOffset);
                    const attributes = obj.attributes || [];

                    // Extract emotion attributes
                    const emotions = {};
                    attributes.forEach(attr => {
                        if (this.emotionMapping[attr.name]) {
                            emotions[attr.name] = attr.confidence || 0;
                        }
                    });

                    if (Object.keys(emotions).length > 0) {
                        emotionTimeline.push({
                            timestamp,
                            emotions,
                            dominantEmotion: this.getDominantEmotion(emotions),
                        });
                    }

                    // Extract landmarks for gaze and blink detection
                    const landmarks = obj.landmarks || [];
                    const gazeInfo = this.extractGazeInfo(landmarks);
                    if (gazeInfo) {
                        gazeData.push({ timestamp, ...gazeInfo });
                    }
                });
            });
        });

        return {
            success: true,
            facesDetected: true,
            emotionTimeline,
            gazeData,
            summary: this.summarizeEmotions(emotionTimeline),
        };
    }

    // Parse timestamp from Google format
    parseTimestamp(timeOffset) {
        if (!timeOffset) return 0;
        const seconds = parseInt(timeOffset.seconds || 0);
        const nanos = parseInt(timeOffset.nanos || 0);
        return seconds + nanos / 1e9;
    }

    // Get dominant emotion from emotion scores
    getDominantEmotion(emotions) {
        let maxEmotion = 'neutral';
        let maxScore = 0;

        Object.entries(emotions).forEach(([emotion, score]) => {
            if (score > maxScore) {
                maxScore = score;
                maxEmotion = emotion;
            }
        });

        return { emotion: maxEmotion, confidence: maxScore };
    }

    // Extract gaze information from facial landmarks
    extractGazeInfo(landmarks) {
        // Find eye landmarks
        const leftEye = landmarks.find(l => l.type === 'LEFT_EYE');
        const rightEye = landmarks.find(l => l.type === 'RIGHT_EYE');
        const noseTip = landmarks.find(l => l.type === 'NOSE_TIP');

        if (!leftEye || !rightEye || !noseTip) return null;

        // Calculate gaze direction based on eye and nose positions
        const eyeCenter = {
            x: (leftEye.x + rightEye.x) / 2,
            y: (leftEye.y + rightEye.y) / 2,
        };

        // Simple gaze aversion detection
        const gazeAversion = Math.abs(eyeCenter.x - 0.5) > 0.2 ||
            Math.abs(eyeCenter.y - 0.4) > 0.2;

        return {
            eyeCenter,
            gazeAversion,
            lookingAtCamera: !gazeAversion,
        };
    }

    // Summarize emotion timeline
    summarizeEmotions(timeline) {
        if (timeline.length === 0) {
            return {
                averageEmotions: {},
                dominantEmotion: 'unknown',
                emotionStability: 1,
                distressPercentage: 0,
            };
        }

        // Calculate average emotion scores
        const emotionSums = {};
        const emotionCounts = {};

        timeline.forEach(frame => {
            Object.entries(frame.emotions).forEach(([emotion, score]) => {
                emotionSums[emotion] = (emotionSums[emotion] || 0) + score;
                emotionCounts[emotion] = (emotionCounts[emotion] || 0) + 1;
            });
        });

        const averageEmotions = {};
        Object.keys(emotionSums).forEach(emotion => {
            averageEmotions[emotion] = emotionSums[emotion] / emotionCounts[emotion];
        });

        // Calculate distress percentage
        const distressEmotions = ['sadness', 'fear', 'anger'];
        const distressFrames = timeline.filter(frame => {
            const dominant = frame.dominantEmotion.emotion;
            return distressEmotions.includes(dominant) && frame.dominantEmotion.confidence > 0.5;
        });
        const distressPercentage = distressFrames.length / timeline.length;

        // Calculate emotion stability (lower variance = more stable)
        const emotionChanges = [];
        for (let i = 1; i < timeline.length; i++) {
            const prev = timeline[i - 1].dominantEmotion.emotion;
            const curr = timeline[i].dominantEmotion.emotion;
            if (prev !== curr) emotionChanges.push(1);
        }
        const emotionStability = 1 - (emotionChanges.length / Math.max(1, timeline.length - 1));

        return {
            averageEmotions,
            dominantEmotion: this.getDominantEmotion(averageEmotions).emotion,
            emotionStability,
            distressPercentage,
            totalFrames: timeline.length,
        };
    }

    // Extract tear/crying indicators from facial analysis
    detectTearIndicators(emotionSummary, gazeData) {
        const indicators = [];
        let tearScore = 0;

        // Prolonged sadness
        if (emotionSummary.distressPercentage > this.thresholds.prolongedSadness) {
            indicators.push('prolonged_sadness');
            tearScore += 0.4;
        }

        // High gaze aversion (looking away, possibly crying)
        if (gazeData && gazeData.length > 0) {
            const aversionRate = gazeData.filter(g => g.gazeAversion).length / gazeData.length;
            if (aversionRate > this.thresholds.gazeAversionThreshold) {
                indicators.push('gaze_aversion');
                tearScore += 0.3;
            }
        }

        // Unstable emotions (rapid changes)
        if (emotionSummary.emotionStability < 0.5) {
            indicators.push('emotional_instability');
            tearScore += 0.3;
        }

        return {
            detected: tearScore > 0.5,
            score: Math.min(1, tearScore),
            indicators,
        };
    }

    // Calculate overall facial risk score
    calculateFacialRiskScore(summary, tearIndicators, gazeAnalysis) {
        let score = 0;
        const factors = [];

        // Distress percentage contribution
        if (summary.distressPercentage > 0.3) {
            score += summary.distressPercentage * 0.4;
            factors.push('Facial distress detected');
        }

        // Tear indicators
        if (tearIndicators.detected) {
            score += tearIndicators.score * 0.3;
            factors.push('Possible crying detected');
        }

        // Emotional instability
        if (summary.emotionStability < 0.5) {
            score += (1 - summary.emotionStability) * 0.2;
            factors.push('Emotional instability');
        }

        // Sadness dominance
        if (summary.dominantEmotion === 'sadness') {
            score += 0.15;
            factors.push('Sadness is dominant emotion');
        }

        return {
            score: Math.min(1, score),
            confidence: 0.6, // Facial analysis has lower confidence than text
            factors,
        };
    }

    // Store video locally (for 30-40 day retention)
    async storeVideoTemporarily(videoBuffer, userId, sessionId) {
        try {
            const result = await localStorage.saveFile(videoBuffer, 'video', userId, sessionId);
            return {
                ...result,
                // For local files, we can construct a file:// URL for local analysis
                signedUrl: `file://${result.path}`,
            };
        } catch (error) {
            console.error('Video storage error:', error.message);
            return {
                success: false,
                error: error.message,
            };
        }
    }

    // Retrieve video from local storage
    async getVideo(relativePath) {
        return await localStorage.getFile(relativePath);
    }

    // Comprehensive facial analysis
    async analyzeFacialExpressions(videoUri) {
        // Analyze video
        const videoAnalysis = await this.analyzeVideo(videoUri);

        if (!videoAnalysis.success || !videoAnalysis.facesDetected) {
            return {
                success: videoAnalysis.success,
                facesDetected: false,
                facialRiskScore: { score: 0, confidence: 0, factors: [] },
                message: 'No faces detected in video',
            };
        }

        // Detect tear indicators
        const tearIndicators = this.detectTearIndicators(
            videoAnalysis.summary,
            videoAnalysis.gazeData
        );

        // Calculate risk score
        const facialRiskScore = this.calculateFacialRiskScore(
            videoAnalysis.summary,
            tearIndicators,
            videoAnalysis.gazeData
        );

        return {
            success: true,
            facesDetected: true,
            emotionSummary: videoAnalysis.summary,
            tearIndicators,
            facialRiskScore,
            timestamp: new Date().toISOString(),
        };
    }

    // Real-time frame analysis (for live video sessions)
    analyzeFrame(frameData) {
        // This would integrate with a real-time facial analysis service
        // For now, returning placeholder analysis
        return {
            timestamp: Date.now(),
            emotions: {
                neutral: 0.7,
                sadness: 0.1,
                happiness: 0.1,
                fear: 0.05,
                anger: 0.05,
            },
            gazeAversion: false,
            blinkDetected: false,
        };
    }
}

module.exports = new FacialAnalysisService();
