const { collections } = require('../config/firebase');

class RiskScoringService {
    constructor() {
        // Modality weights for fusion
        this.modalityWeights = {
            text: 0.4,
            voice: 0.35,
            facial: 0.25,
        };

        // Time decay factor (older signals have less weight)
        this.timeDecayHalfLife = 24 * 60 * 60 * 1000; // 24 hours in ms

        // Escalation thresholds
        this.thresholds = {
            tier1: 0.3, // In-app support
            tier2: 0.5, // Safety check
            tier3: 0.7, // Human review
            tier4: 0.85, // Trusted contact
            tier5: 0.95, // Emergency services
            immediateRisk: 0.9,
        };

        // Minimum signals required for escalation
        this.minSignalsForEscalation = 2;

        // Persistence window (hours)
        this.persistenceWindow = 48;
    }

    // Fuse multimodal signals into unified risk score
    fuseSignals(textAnalysis, voiceAnalysis, facialAnalysis) {
        const signals = [];
        let weightedSum = 0;
        let totalWeight = 0;

        // Add text signal
        if (textAnalysis && textAnalysis.textRiskScore) {
            const score = textAnalysis.textRiskScore.score;
            const confidence = textAnalysis.textRiskScore.confidence;
            signals.push({
                modality: 'text',
                score,
                confidence,
                factors: textAnalysis.textRiskScore.factors,
                immediateRisk: textAnalysis.textRiskScore.immediateRisk,
            });
            weightedSum += score * this.modalityWeights.text * confidence;
            totalWeight += this.modalityWeights.text * confidence;
        }

        // Add voice signal
        if (voiceAnalysis && voiceAnalysis.voiceRiskScore) {
            const score = voiceAnalysis.voiceRiskScore.score;
            const confidence = voiceAnalysis.voiceRiskScore.confidence;
            signals.push({
                modality: 'voice',
                score,
                confidence,
                factors: voiceAnalysis.voiceRiskScore.factors,
            });
            weightedSum += score * this.modalityWeights.voice * confidence;
            totalWeight += this.modalityWeights.voice * confidence;
        }

        // Add facial signal
        if (facialAnalysis && facialAnalysis.facialRiskScore) {
            const score = facialAnalysis.facialRiskScore.score;
            const confidence = facialAnalysis.facialRiskScore.confidence;
            signals.push({
                modality: 'facial',
                score,
                confidence,
                factors: facialAnalysis.facialRiskScore.factors,
            });
            weightedSum += score * this.modalityWeights.facial * confidence;
            totalWeight += this.modalityWeights.facial * confidence;
        }

        // Calculate fused score
        const fusedScore = totalWeight > 0 ? weightedSum / totalWeight : 0;

        // Check for immediate risk
        const immediateRisk = signals.some(s => s.immediateRisk);

        // Collect all factors
        const allFactors = signals.flatMap(s => s.factors || []);

        return {
            fusedScore: Math.min(1, fusedScore),
            signalCount: signals.length,
            signals,
            immediateRisk,
            factors: [...new Set(allFactors)], // Unique factors
            confidence: totalWeight / (this.modalityWeights.text + this.modalityWeights.voice + this.modalityWeights.facial),
        };
    }

    // Apply time decay to historical scores
    applyTimeDecay(score, timestamp) {
        const now = Date.now();
        const age = now - new Date(timestamp).getTime();
        const decayFactor = Math.pow(0.5, age / this.timeDecayHalfLife);
        return score * decayFactor;
    }

    // Get historical risk scores for a user
    async getHistoricalScores(userId, windowHours = 72) {
        try {
            const windowStart = new Date(Date.now() - windowHours * 60 * 60 * 1000);

            const snapshot = await collections.riskScores
                .where('userId', '==', userId)
                .where('timestamp', '>=', windowStart)
                .orderBy('timestamp', 'desc')
                .limit(50)
                .get();

            return snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
            }));
        } catch (error) {
            console.error('Error fetching historical scores:', error.message);
            return [];
        }
    }

    // Calculate trend-based risk (persistence over time)
    calculateTrendRisk(historicalScores) {
        if (historicalScores.length === 0) {
            return {
                trend: 'unknown',
                persistentHighRisk: false,
                averageScore: 0,
                maxScore: 0,
                trendScore: 0,
            };
        }

        // Apply time decay and calculate weighted average
        const decayedScores = historicalScores.map(score => ({
            ...score,
            decayedScore: this.applyTimeDecay(score.fusedScore, score.timestamp),
        }));

        const avgScore = decayedScores.reduce((sum, s) => sum + s.decayedScore, 0) / decayedScores.length;
        const maxScore = Math.max(...decayedScores.map(s => s.fusedScore));

        // Check for persistence (high scores over multiple sessions)
        const highRiskCount = decayedScores.filter(s => s.fusedScore > this.thresholds.tier2).length;
        const persistentHighRisk = highRiskCount >= 3 && avgScore > this.thresholds.tier2;

        // Determine trend direction
        let trend = 'stable';
        if (historicalScores.length >= 3) {
            const recentAvg = historicalScores.slice(0, 3).reduce((sum, s) => sum + s.fusedScore, 0) / 3;
            const olderAvg = historicalScores.slice(-3).reduce((sum, s) => sum + s.fusedScore, 0) / 3;

            if (recentAvg > olderAvg + 0.1) trend = 'increasing';
            else if (recentAvg < olderAvg - 0.1) trend = 'decreasing';
        }

        // Trend-adjusted score
        let trendScore = avgScore;
        if (trend === 'increasing') trendScore *= 1.2;
        if (persistentHighRisk) trendScore *= 1.3;

        return {
            trend,
            persistentHighRisk,
            averageScore: avgScore,
            maxScore,
            trendScore: Math.min(1, trendScore),
            highRiskSessionCount: highRiskCount,
        };
    }

    // Determine escalation tier
    determineEscalationTier(currentScore, trendAnalysis, signals) {
        // Immediate risk override
        if (signals.find(s => s.immediateRisk)) {
            return {
                tier: 5,
                name: 'emergency',
                description: 'Immediate risk detected - emergency protocol',
                requiresHumanReview: true,
                autoEscalate: false,
            };
        }

        // Check multi-signal requirement
        const significantSignals = signals.filter(s => s.score > 0.4);
        if (significantSignals.length < this.minSignalsForEscalation && currentScore < this.thresholds.tier4) {
            // Require multiple signals for escalation (except very high risk)
            return {
                tier: Math.min(2, this.getTierFromScore(currentScore)),
                name: this.getTierName(Math.min(2, this.getTierFromScore(currentScore))),
                description: 'Insufficient multi-signal confirmation',
                requiresHumanReview: false,
                autoEscalate: false,
                note: 'Single-signal detection - monitoring only',
            };
        }

        // Use combined score for tier determination
        const combinedScore = (currentScore + trendAnalysis.trendScore) / 2;
        const tier = this.getTierFromScore(combinedScore);

        return {
            tier,
            name: this.getTierName(tier),
            description: this.getTierDescription(tier),
            requiresHumanReview: tier >= 3,
            autoEscalate: tier >= 4 && trendAnalysis.persistentHighRisk,
            persistentHighRisk: trendAnalysis.persistentHighRisk,
            trend: trendAnalysis.trend,
        };
    }

    // Get tier number from score
    getTierFromScore(score) {
        if (score >= this.thresholds.tier5) return 5;
        if (score >= this.thresholds.tier4) return 4;
        if (score >= this.thresholds.tier3) return 3;
        if (score >= this.thresholds.tier2) return 2;
        if (score >= this.thresholds.tier1) return 1;
        return 0;
    }

    // Get tier name
    getTierName(tier) {
        const names = {
            0: 'normal',
            1: 'support',
            2: 'safety_check',
            3: 'human_review',
            4: 'trusted_contact',
            5: 'emergency',
        };
        return names[tier] || 'unknown';
    }

    // Get tier description
    getTierDescription(tier) {
        const descriptions = {
            0: 'No concerning indicators detected',
            1: 'Mild distress - offering in-app support resources',
            2: 'Moderate concern - initiating safety check conversation',
            3: 'Elevated risk - flagging for human reviewer assessment',
            4: 'High risk - preparing trusted contact notification (pending approval)',
            5: 'Critical risk - emergency protocol activation required',
        };
        return descriptions[tier] || 'Unknown tier';
    }

    // Generate explainability summary for human reviewers
    generateExplainability(fusedResult, trendAnalysis, escalation) {
        const summary = {
            overallRisk: fusedResult.fusedScore,
            riskLevel: escalation.name,
            confidence: fusedResult.confidence,

            contributingFactors: fusedResult.factors,

            signalBreakdown: fusedResult.signals.map(s => ({
                modality: s.modality,
                score: s.score,
                confidence: s.confidence,
                topFactors: s.factors?.slice(0, 3) || [],
            })),

            temporalAnalysis: {
                trend: trendAnalysis.trend,
                averageRecentScore: trendAnalysis.averageScore,
                persistentRisk: trendAnalysis.persistentHighRisk,
                highRiskSessions: trendAnalysis.highRiskSessionCount,
            },

            escalationRationale: [
                escalation.description,
                escalation.note || null,
                trendAnalysis.persistentHighRisk ? 'Persistent elevated risk over multiple sessions' : null,
                fusedResult.signalCount >= 2 ? `Multi-modal confirmation (${fusedResult.signalCount} signals)` : null,
            ].filter(Boolean),

            timestamp: new Date().toISOString(),
        };

        return summary;
    }

    // Save risk score to database
    async saveRiskScore(userId, sessionId, scoreData) {
        try {
            const docRef = await collections.riskScores.add({
                userId,
                sessionId,
                ...scoreData,
                timestamp: new Date(),
                createdAt: new Date(),
            });

            return {
                success: true,
                id: docRef.id,
            };
        } catch (error) {
            console.error('Error saving risk score:', error.message);
            return {
                success: false,
                error: error.message,
            };
        }
    }

    // Comprehensive risk assessment
    async assessRisk(userId, sessionId, textAnalysis, voiceAnalysis, facialAnalysis) {
        // Fuse current session signals
        const fusedResult = this.fuseSignals(textAnalysis, voiceAnalysis, facialAnalysis);

        // Get historical context
        const historicalScores = await this.getHistoricalScores(userId, this.persistenceWindow);
        const trendAnalysis = this.calculateTrendRisk(historicalScores);

        // Determine escalation tier
        const escalation = this.determineEscalationTier(
            fusedResult.fusedScore,
            trendAnalysis,
            fusedResult.signals
        );

        // Generate explainability
        const explainability = this.generateExplainability(fusedResult, trendAnalysis, escalation);

        // Compile final result
        const riskAssessment = {
            fusedScore: fusedResult.fusedScore,
            signalCount: fusedResult.signalCount,
            immediateRisk: fusedResult.immediateRisk,
            confidence: fusedResult.confidence,
            escalation,
            trend: trendAnalysis,
            explainability,
            timestamp: new Date().toISOString(),
        };

        // Save to database
        await this.saveRiskScore(userId, sessionId, riskAssessment);

        return riskAssessment;
    }
}

module.exports = new RiskScoringService();
