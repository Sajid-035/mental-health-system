const CryptoJS = require('crypto-js');

const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'default-32-character-key-here!!';

// Encrypt sensitive data
const encrypt = (data) => {
    if (!data) return null;

    const dataString = typeof data === 'object' ? JSON.stringify(data) : String(data);
    return CryptoJS.AES.encrypt(dataString, ENCRYPTION_KEY).toString();
};

// Decrypt sensitive data
const decrypt = (encryptedData) => {
    if (!encryptedData) return null;

    try {
        const bytes = CryptoJS.AES.decrypt(encryptedData, ENCRYPTION_KEY);
        const decryptedString = bytes.toString(CryptoJS.enc.Utf8);

        // Try to parse as JSON, otherwise return as string
        try {
            return JSON.parse(decryptedString);
        } catch {
            return decryptedString;
        }
    } catch (error) {
        console.error('Decryption error:', error.message);
        return null;
    }
};

// Hash sensitive identifiers (one-way)
const hashIdentifier = (identifier) => {
    if (!identifier) return null;
    return CryptoJS.SHA256(identifier + ENCRYPTION_KEY).toString();
};

// Middleware to encrypt response data
const encryptResponse = (req, res, next) => {
    const originalJson = res.json.bind(res);

    res.json = (data) => {
        // Don't encrypt error responses
        if (data.success === false) {
            return originalJson(data);
        }

        // Encrypt sensitive fields if present
        if (data.data && data.data.messages) {
            data.data.messages = data.data.messages.map(msg => ({
                ...msg,
                content: encrypt(msg.content),
            }));
        }

        return originalJson(data);
    };

    next();
};

// Middleware to decrypt request data
const decryptRequest = (req, res, next) => {
    if (req.body && req.body.encryptedData) {
        try {
            req.body.data = decrypt(req.body.encryptedData);
            delete req.body.encryptedData;
        } catch (error) {
            return res.status(400).json({
                success: false,
                error: 'Failed to decrypt request data',
            });
        }
    }
    next();
};

// Generate secure random token
const generateSecureToken = (length = 32) => {
    return CryptoJS.lib.WordArray.random(length).toString();
};

// Anonymize user data for reviewers
const anonymizeForReview = (userData) => {
    return {
        anonymousId: hashIdentifier(userData.uid),
        sessionCount: userData.sessionCount,
        riskHistory: userData.riskHistory,
        lastActiveDate: userData.lastActiveDate,
        // No personal identifiers
    };
};

module.exports = {
    encrypt,
    decrypt,
    hashIdentifier,
    encryptResponse,
    decryptRequest,
    generateSecureToken,
    anonymizeForReview,
};
