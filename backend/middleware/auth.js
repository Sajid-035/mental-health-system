const jwt = require('jsonwebtoken');
const { auth } = require('../config/firebase');

// Verify JWT token middleware
const verifyToken = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({
                success: false,
                error: 'No token provided'
            });
        }

        const token = authHeader.split(' ')[1];

        // Verify JWT token
        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        // Attach user info to request
        req.user = {
            uid: decoded.uid,
            email: decoded.email,
            role: decoded.role || 'user',
        };

        next();
    } catch (error) {
        console.error('Auth middleware error:', error.message);
        return res.status(401).json({
            success: false,
            error: 'Invalid or expired token'
        });
    }
};

// Verify Firebase ID token (for Firebase Auth users)
const verifyFirebaseToken = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({
                success: false,
                error: 'No token provided'
            });
        }

        const idToken = authHeader.split(' ')[1];

        // Verify Firebase ID token
        const decodedToken = await auth.verifyIdToken(idToken);

        req.user = {
            uid: decodedToken.uid,
            email: decodedToken.email,
            role: decodedToken.role || 'user',
        };

        next();
    } catch (error) {
        console.error('Firebase auth error:', error.message);
        return res.status(401).json({
            success: false,
            error: 'Invalid Firebase token'
        });
    }
};

// Check if user is a reviewer
const isReviewer = (req, res, next) => {
    if (req.user.role !== 'reviewer' && req.user.role !== 'admin') {
        return res.status(403).json({
            success: false,
            error: 'Access denied. Reviewer role required.'
        });
    }
    next();
};

// Check if user is admin
const isAdmin = (req, res, next) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({
            success: false,
            error: 'Access denied. Admin role required.'
        });
    }
    next();
};

// Rate limiting for sensitive operations
const rateLimit = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_REQUESTS = 30;

const rateLimiter = (req, res, next) => {
    const key = req.user?.uid || req.ip;
    const now = Date.now();

    if (!rateLimit.has(key)) {
        rateLimit.set(key, { count: 1, startTime: now });
        return next();
    }

    const userData = rateLimit.get(key);

    if (now - userData.startTime > RATE_LIMIT_WINDOW) {
        rateLimit.set(key, { count: 1, startTime: now });
        return next();
    }

    if (userData.count >= MAX_REQUESTS) {
        return res.status(429).json({
            success: false,
            error: 'Too many requests. Please try again later.'
        });
    }

    userData.count++;
    next();
};

module.exports = {
    verifyToken,
    verifyFirebaseToken,
    isReviewer,
    isAdmin,
    rateLimiter,
};
