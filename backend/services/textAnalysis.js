const natural = require('natural');
const OpenAI = require('openai');

// Initialize natural.js sentiment analyzer
const Analyzer = natural.SentimentAnalyzer;
const stemmer = natural.PorterStemmer;
const tokenizer = new natural.WordTokenizer();
const sentimentAnalyzer = new Analyzer('English', stemmer, 'afinn');

// Initialize OpenAI
const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

// High-risk keywords and phrases (professionally validated list would be needed in production)
const HIGH_RISK_KEYWORDS = [
    'suicide', 'kill myself', 'end my life', 'want to die', 'better off dead',
    'no reason to live', 'can\'t go on', 'ending it all', 'goodbye forever',
    'final goodbye', 'no way out', 'burden to everyone', 'nobody would miss me',
    'planning to end', 'my last day', 'won\'t be here tomorrow',
];

const MODERATE_RISK_KEYWORDS = [
    'hopeless', 'worthless', 'emptiness', 'can\'t take it anymore',
    'exhausted of life', 'giving up', 'disappear', 'escape everything',
    'numb', 'invisible', 'alone', 'nobody cares', 'failure',
];

class TextAnalysisService {
    constructor() {
        this.sentimentCache = new Map();
    }

    // Analyze text sentiment using natural.js (AFINN-based)
    async analyzeSentiment(text) {
        try {
            // Tokenize the text
            const tokens = tokenizer.tokenize(text.toLowerCase());

            if (!tokens || tokens.length === 0) {
                return { score: 0, magnitude: 0, normalized: 0.5 };
            }

            // Get sentiment score using natural.js
            const score = sentimentAnalyzer.getSentiment(tokens);

            // Calculate magnitude based on word count and sentiment variance
            const magnitude = Math.min(Math.abs(score) * tokens.length * 0.1, 5);

            return {
                score: Math.max(-1, Math.min(1, score)), // Clamp to [-1, 1]
                magnitude: magnitude,
                normalized: this.normalizeSentiment(score, magnitude),
            };
        } catch (error) {
            console.error('Sentiment analysis error:', error.message);
            // Fallback to basic analysis
            return this.basicSentimentAnalysis(text);
        }
    }

    // Normalize sentiment to risk-relevant scale (0-1, higher = more concerning)
    normalizeSentiment(score, magnitude) {
        // Convert from [-1, 1] to [0, 1] where 1 is most negative/concerning
        const negativity = (1 - score) / 2;
        // Weight by magnitude (stronger emotions are more significant)
        const magnitudeWeight = Math.min(magnitude / 5, 1);
        return negativity * (0.5 + 0.5 * magnitudeWeight);
    }

    // Basic fallback sentiment analysis
    basicSentimentAnalysis(text) {
        const lowerText = text.toLowerCase();
        let negativeCount = 0;
        let positiveWords = ['happy', 'good', 'great', 'love', 'hope', 'better', 'glad'];
        let negativeWords = ['sad', 'bad', 'terrible', 'hate', 'angry', 'frustrated', 'awful'];

        positiveWords.forEach(word => {
            if (lowerText.includes(word)) negativeCount--;
        });
        negativeWords.forEach(word => {
            if (lowerText.includes(word)) negativeCount++;
        });

        const score = Math.max(-1, Math.min(1, -negativeCount * 0.2));
        return {
            score,
            magnitude: Math.abs(negativeCount) * 0.5,
            normalized: (1 - score) / 2,
        };
    }

    // Detect high-risk keywords and phrases
    detectRiskKeywords(text) {
        const lowerText = text.toLowerCase();
        const detectedHigh = [];
        const detectedModerate = [];

        HIGH_RISK_KEYWORDS.forEach(keyword => {
            if (lowerText.includes(keyword)) {
                detectedHigh.push(keyword);
            }
        });

        MODERATE_RISK_KEYWORDS.forEach(keyword => {
            if (lowerText.includes(keyword)) {
                detectedModerate.push(keyword);
            }
        });

        return {
            highRisk: detectedHigh,
            moderateRisk: detectedModerate,
            riskLevel: detectedHigh.length > 0 ? 'high' :
                detectedModerate.length > 0 ? 'moderate' : 'low',
            keywordScore: Math.min(1, detectedHigh.length * 0.3 + detectedModerate.length * 0.1),
        };
    }

    // Analyze context and intent using GPT-4
    async analyzeContext(text, conversationHistory = []) {
        try {
            const systemPrompt = `You are a mental health risk assessment AI. Analyze the following message for signs of emotional distress, suicidal ideation, or crisis. 
      
      Respond with a JSON object containing:
      - distressLevel: number 0-1 (0 = no distress, 1 = severe distress)
      - suicidalIdeation: boolean
      - immediateRisk: boolean (true if imminent danger)
      - emotionalState: string (primary emotion detected)
      - concerningPatterns: array of strings describing concerning elements
      - protectiveFactors: array of strings describing positive elements
      - recommendedResponse: string (suggested supportive response approach)
      
      Be conservative - only flag as high risk if clear indicators are present.
      Consider context from conversation history if provided.`;

            const messages = [
                { role: 'system', content: systemPrompt },
                ...conversationHistory.slice(-5).map(msg => ({
                    role: msg.isUser ? 'user' : 'assistant',
                    content: msg.content,
                })),
                { role: 'user', content: `Analyze this message: "${text}"` },
            ];

            const response = await openai.chat.completions.create({
                model: 'gpt-4',
                messages,
                temperature: 0.3,
                response_format: { type: 'json_object' },
            });

            const analysis = JSON.parse(response.choices[0].message.content);
            return {
                ...analysis,
                success: true,
            };
        } catch (error) {
            console.error('Context analysis error:', error.message);
            return {
                distressLevel: 0.5,
                suicidalIdeation: false,
                immediateRisk: false,
                emotionalState: 'unknown',
                concerningPatterns: [],
                protectiveFactors: [],
                recommendedResponse: 'empathetic listening',
                success: false,
                error: error.message,
            };
        }
    }

    // Generate empathetic AI response
    async generateResponse(userMessage, analysisResult, userPreferences = {}) {
        try {
            const systemPrompt = `You are a compassionate mental health support AI. Your role is to:
      - Listen empathetically without judgment
      - Validate feelings
      - Offer gentle support and grounding techniques
      - Never diagnose or label
      - Ask open-ended questions to encourage expression
      - Suggest professional help when appropriate
      
      Current emotional context: ${analysisResult.emotionalState || 'uncertain'}
      Distress level: ${analysisResult.distressLevel || 'unknown'}
      
      Keep responses warm, concise, and supportive. Use simple language.`;

            const response = await openai.chat.completions.create({
                model: 'gpt-4',
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userMessage },
                ],
                temperature: 0.7,
                max_tokens: 300,
            });

            return {
                response: response.choices[0].message.content,
                success: true,
            };
        } catch (error) {
            console.error('Response generation error:', error.message);
            return {
                response: "I'm here with you. What you're feeling matters, and I'm listening. Would you like to tell me more about what's on your mind?",
                success: false,
                error: error.message,
            };
        }
    }

    // Comprehensive text analysis combining all methods
    async analyzeMessage(text, conversationHistory = []) {
        const [sentiment, contextAnalysis] = await Promise.all([
            this.analyzeSentiment(text),
            this.analyzeContext(text, conversationHistory),
        ]);

        const keywordAnalysis = this.detectRiskKeywords(text);

        // Calculate combined text risk score
        const textRiskScore = this.calculateTextRiskScore(
            sentiment,
            keywordAnalysis,
            contextAnalysis
        );

        return {
            sentiment,
            keywords: keywordAnalysis,
            context: contextAnalysis,
            textRiskScore,
            timestamp: new Date().toISOString(),
            messageLength: text.length,
        };
    }

    // Calculate combined text risk score
    calculateTextRiskScore(sentiment, keywords, context) {
        const weights = {
            sentiment: 0.2,
            keywords: 0.35,
            context: 0.45,
        };

        const sentimentScore = sentiment.normalized;
        const keywordScore = keywords.keywordScore;
        const contextScore = context.distressLevel || 0;

        // Immediate risk override
        if (context.immediateRisk || keywords.highRisk.length >= 2) {
            return {
                score: 0.95,
                confidence: 0.9,
                immediateRisk: true,
                factors: ['Immediate risk indicators detected'],
            };
        }

        const combinedScore =
            sentimentScore * weights.sentiment +
            keywordScore * weights.keywords +
            contextScore * weights.context;

        return {
            score: Math.min(1, combinedScore),
            confidence: context.success ? 0.8 : 0.5,
            immediateRisk: false,
            factors: [
                sentimentScore > 0.6 ? 'Negative sentiment detected' : null,
                keywords.highRisk.length > 0 ? 'High-risk keywords present' : null,
                keywords.moderateRisk.length > 0 ? 'Moderate-risk language' : null,
                contextScore > 0.6 ? 'Contextual distress indicators' : null,
            ].filter(Boolean),
        };
    }
}

module.exports = new TextAnalysisService();
