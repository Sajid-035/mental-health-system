// Voice Analysis Service
// Transcription is handled client-side via Web Speech API
// This service receives pre-transcribed text and audio features from frontend

const localStorage = require('../utils/localStorage');

class VoiceAnalysisService {
    constructor() {
        // Voice feature thresholds for risk assessment
        this.thresholds = {
            lowPitchVariance: 20, // Hz - monotone indicator
            slowSpeechRate: 100, // words per minute
            fastSpeechRate: 200, // words per minute - agitation
            longPauseThreshold: 3, // seconds
            lowEnergyThreshold: 0.3, // normalized
        };
    }

    // Process transcription from frontend Web Speech API
    async processTranscription(transcriptionData) {
        const {
            transcription = '',
            confidence = 0.8,
            wordTimings = [],
            isFinal = true
        } = transcriptionData;

        return {
            transcription,
            wordTimings,
            confidence,
            isFinal,
            success: true,
        };
    }

    // Analyze audio features from frontend (pitchy + YAMNet)
    async analyzeFromFrontend(frontendData) {
        const {
            transcription = '',
            pitchData = {},
            cryingDetection = {},
            volumeData = {},
            wordTimings = [],
            duration = 0
        } = frontendData;

        // Extract voice features from frontend-provided data
        const voiceFeatures = this.extractVoiceFeatures({
            pitchData: pitchData.values || [],
            energyData: volumeData.values || [],
            duration,
            wordTimings,
        });

        // Handle crying detection from YAMNet
        const cryingAnalysis = {
            detected: cryingDetection.detected || false,
            score: cryingDetection.confidence || 0,
            indicators: cryingDetection.detected ? ['yamnet_crying_detection'] : [],
        };

        // Calculate voice risk score
        const voiceRiskScore = this.calculateVoiceRiskScore(voiceFeatures);

        // Add crying to risk if detected
        if (cryingAnalysis.detected) {
            voiceRiskScore.score = Math.min(1, voiceRiskScore.score + 0.3);
            voiceRiskScore.factors.push('Crying/sobbing detected');
        }

        return {
            transcription,
            transcriptionConfidence: pitchData.clarity || 0.8,
            voiceFeatures,
            cryingAnalysis,
            voiceRiskScore,
            timestamp: new Date().toISOString(),
        };
    }

    // Extract voice features from audio metadata
    extractVoiceFeatures(audioMetadata) {
        const {
            pitchData = [],
            energyData = [],
            duration = 0,
            wordTimings = [],
        } = audioMetadata;

        // Calculate pitch statistics
        const pitchStats = this.calculateStats(pitchData);

        // Calculate energy statistics
        const energyStats = this.calculateStats(energyData);

        // Calculate speech rate (words per minute)
        const wordCount = wordTimings.length;
        const speechRate = duration > 0 ? (wordCount / duration) * 60 : 0;

        // Detect pauses
        const pauses = this.detectPauses(wordTimings);

        // Detect voice tremor (pitch instability)
        const tremorScore = this.detectTremor(pitchData);

        return {
            pitch: {
                mean: pitchStats.mean,
                variance: pitchStats.variance,
                range: pitchStats.max - pitchStats.min,
                monotone: pitchStats.variance < this.thresholds.lowPitchVariance,
            },
            energy: {
                mean: energyStats.mean,
                variance: energyStats.variance,
                low: energyStats.mean < this.thresholds.lowEnergyThreshold,
            },
            speech: {
                rate: speechRate,
                slow: speechRate < this.thresholds.slowSpeechRate && speechRate > 0,
                fast: speechRate > this.thresholds.fastSpeechRate,
                wordCount,
                duration,
            },
            pauses: {
                count: pauses.length,
                totalDuration: pauses.reduce((sum, p) => sum + p.duration, 0),
                longPauses: pauses.filter(p => p.duration > this.thresholds.longPauseThreshold).length,
                pauses: pauses.slice(0, 10), // Keep first 10 for analysis
            },
            tremor: {
                score: tremorScore,
                detected: tremorScore > 0.5,
            },
        };
    }

    // Calculate statistical measures
    calculateStats(data) {
        if (!data || data.length === 0) {
            return { mean: 0, variance: 0, min: 0, max: 0 };
        }

        const n = data.length;
        const mean = data.reduce((sum, val) => sum + val, 0) / n;
        const variance = data.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / n;
        const min = Math.min(...data);
        const max = Math.max(...data);

        return { mean, variance, min, max };
    }

    // Detect pauses in speech
    detectPauses(wordTimings) {
        const pauses = [];

        for (let i = 1; i < wordTimings.length; i++) {
            const gap = wordTimings[i].startTime - wordTimings[i - 1].endTime;
            if (gap > 0.5) { // Pause threshold: 0.5 seconds
                pauses.push({
                    startTime: wordTimings[i - 1].endTime,
                    duration: gap,
                    afterWord: wordTimings[i - 1].word,
                    beforeWord: wordTimings[i].word,
                });
            }
        }

        return pauses;
    }

    // Detect voice tremor (pitch instability)
    detectTremor(pitchData) {
        if (!pitchData || pitchData.length < 10) return 0;

        // Calculate short-term pitch variations
        const variations = [];
        for (let i = 1; i < pitchData.length; i++) {
            variations.push(Math.abs(pitchData[i] - pitchData[i - 1]));
        }

        // High-frequency variations indicate tremor
        const highFreqVariations = variations.filter(v => v > 10).length;
        return Math.min(1, highFreqVariations / variations.length * 3);
    }

    // Detect crying or sobbing patterns
    detectCryingPatterns(audioFeatures) {
        const indicators = [];
        let cryingScore = 0;

        // Irregular breathing patterns
        if (audioFeatures.pauses.longPauses > 2) {
            indicators.push('irregular_pauses');
            cryingScore += 0.2;
        }

        // Voice tremor
        if (audioFeatures.tremor.detected) {
            indicators.push('voice_tremor');
            cryingScore += 0.3;
        }

        // Low energy with high pitch variance (emotional distress)
        if (audioFeatures.energy.low && audioFeatures.pitch.variance > 50) {
            indicators.push('emotional_voice');
            cryingScore += 0.3;
        }

        // Slow speech with pauses
        if (audioFeatures.speech.slow && audioFeatures.pauses.count > 5) {
            indicators.push('hesitant_speech');
            cryingScore += 0.2;
        }

        return {
            detected: cryingScore > 0.5,
            score: Math.min(1, cryingScore),
            indicators,
        };
    }

    // Calculate overall voice risk score
    calculateVoiceRiskScore(voiceFeatures) {
        let score = 0;
        const factors = [];

        // Monotone voice (depression indicator)
        if (voiceFeatures.pitch.monotone) {
            score += 0.2;
            factors.push('Monotone voice pattern');
        }

        // Low energy
        if (voiceFeatures.energy.low) {
            score += 0.15;
            factors.push('Low vocal energy');
        }

        // Slow speech
        if (voiceFeatures.speech.slow) {
            score += 0.15;
            factors.push('Slowed speech rate');
        }

        // Agitated speech
        if (voiceFeatures.speech.fast) {
            score += 0.1;
            factors.push('Agitated speech rate');
        }

        // Long pauses
        if (voiceFeatures.pauses.longPauses > 2) {
            score += 0.2;
            factors.push('Extended silent pauses');
        }

        // Voice tremor
        if (voiceFeatures.tremor.detected) {
            score += 0.2;
            factors.push('Voice instability/tremor');
        }

        return {
            score: Math.min(1, score),
            confidence: 0.7, // Voice analysis has moderate confidence
            factors,
        };
    }

    // Store audio locally (for 30-40 day retention)
    async storeAudioTemporarily(audioBuffer, userId, sessionId) {
        try {
            const result = await localStorage.saveFile(audioBuffer, 'audio', userId, sessionId);
            return result;
        } catch (error) {
            console.error('Audio storage error:', error.message);
            return {
                success: false,
                error: error.message,
            };
        }
    }

    // Retrieve audio from local storage
    async getAudio(relativePath) {
        return await localStorage.getFile(relativePath);
    }

    // Comprehensive audio analysis
    async analyzeAudio(audioBuffer, config = {}) {
        // Transcribe audio
        const transcription = await this.transcribeAudio(audioBuffer, config);

        // For now, we'll use placeholder feature extraction
        // In production, this would integrate with audio processing libraries
        const mockAudioMetadata = {
            pitchData: this.generateMockPitchData(),
            energyData: this.generateMockEnergyData(),
            duration: 60, // seconds
            wordTimings: transcription.wordTimings,
        };

        // Extract voice features
        const voiceFeatures = this.extractVoiceFeatures(mockAudioMetadata);

        // Detect crying patterns
        const cryingAnalysis = this.detectCryingPatterns(voiceFeatures);

        // Calculate voice risk score
        const voiceRiskScore = this.calculateVoiceRiskScore(voiceFeatures);

        return {
            transcription: transcription.transcription,
            transcriptionConfidence: transcription.confidence,
            voiceFeatures,
            cryingAnalysis,
            voiceRiskScore,
            timestamp: new Date().toISOString(),
        };
    }

    // Mock data generators (for development - replace with real audio processing)
    generateMockPitchData() {
        return Array(100).fill(0).map(() => 100 + Math.random() * 100);
    }

    generateMockEnergyData() {
        return Array(100).fill(0).map(() => Math.random());
    }
}

module.exports = new VoiceAnalysisService();
