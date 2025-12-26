const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const { collections, auth } = require('../config/firebase');
const { encrypt, decrypt, generateSecureToken } = require('../middleware/encryption');
const { verifyToken } = require('../middleware/auth');

// Validation middleware
const registerValidation = [
    body('email').isEmail().normalizeEmail(),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('displayName').optional().trim().escape(),
    body('consent').isObject().withMessage('Consent settings required'),
];

const loginValidation = [
    body('email').isEmail().normalizeEmail(),
    body('password').exists(),
];

// Register new user with consent
router.post('/register', registerValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { email, password, displayName, consent, anonymousMode } = req.body;

        // Check if user already exists
        const existingUser = await collections.users.where('email', '==', encrypt(email)).get();
        if (!existingUser.empty) {
            return res.status(400).json({ success: false, error: 'Email already registered' });
        }

        // Create Firebase Auth user
        let firebaseUser;
        try {
            firebaseUser = await auth.createUser({
                email,
                password,
                displayName: displayName || 'Anonymous User',
            });
        } catch (firebaseError) {
            return res.status(400).json({ success: false, error: firebaseError.message });
        }

        // Hash password for backup auth
        const hashedPassword = await bcrypt.hash(password, 12);

        // Create user document with consent
        const userData = {
            uid: firebaseUser.uid,
            email: encrypt(email),
            displayName: anonymousMode ? 'Anonymous User' : displayName,
            anonymousMode: anonymousMode || false,
            passwordHash: hashedPassword,
            role: 'user',
            consent: {
                textAnalysis: consent.textAnalysis !== false,
                voiceAnalysis: consent.voiceAnalysis || false,
                videoAnalysis: consent.videoAnalysis || false,
                dataRetention: consent.dataRetention || 35, // Default 35 days
                trustedContactNotification: consent.trustedContactNotification || false,
                parentNotification: consent.parentNotification || false,
                consentTimestamp: new Date(),
                consentVersion: '1.0',
            },
            settings: {
                preferredModality: 'text',
                notifications: true,
                darkMode: false,
            },
            createdAt: new Date(),
            lastActive: new Date(),
            sessionCount: 0,
        };

        await collections.users.doc(firebaseUser.uid).set(userData);

        // Generate JWT token
        const token = jwt.sign(
            { uid: firebaseUser.uid, email, role: 'user' },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
        );

        // Log registration
        await collections.auditLogs.add({
            action: 'user_registered',
            userId: firebaseUser.uid,
            timestamp: new Date(),
            consentVersion: '1.0',
        });

        res.status(201).json({
            success: true,
            message: 'Registration successful',
            data: {
                uid: firebaseUser.uid,
                displayName: userData.displayName,
                token,
            },
        });
    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ success: false, error: 'Registration failed' });
    }
});

// Login
router.post('/login', loginValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { email, password } = req.body;

        // Find user by encrypted email
        const usersSnapshot = await collections.users
            .where('email', '==', encrypt(email))
            .limit(1)
            .get();

        if (usersSnapshot.empty) {
            return res.status(401).json({ success: false, error: 'Invalid credentials' });
        }

        const userDoc = usersSnapshot.docs[0];
        const userData = userDoc.data();

        // Verify password
        const isValidPassword = await bcrypt.compare(password, userData.passwordHash);
        if (!isValidPassword) {
            return res.status(401).json({ success: false, error: 'Invalid credentials' });
        }

        // Update last active
        await collections.users.doc(userData.uid).update({
            lastActive: new Date(),
        });

        // Generate JWT token
        const token = jwt.sign(
            { uid: userData.uid, email, role: userData.role },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
        );

        res.json({
            success: true,
            message: 'Login successful',
            data: {
                uid: userData.uid,
                displayName: userData.displayName,
                consent: userData.consent,
                token,
            },
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ success: false, error: 'Login failed' });
    }
});

// Get current user profile
router.get('/me', verifyToken, async (req, res) => {
    try {
        const userDoc = await collections.users.doc(req.user.uid).get();

        if (!userDoc.exists) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        const userData = userDoc.data();

        res.json({
            success: true,
            data: {
                uid: userData.uid,
                displayName: userData.displayName,
                anonymousMode: userData.anonymousMode,
                consent: userData.consent,
                settings: userData.settings,
                sessionCount: userData.sessionCount,
                createdAt: userData.createdAt,
            },
        });
    } catch (error) {
        console.error('Get user error:', error);
        res.status(500).json({ success: false, error: 'Failed to get user profile' });
    }
});

// Update consent settings
router.put('/consent', verifyToken, async (req, res) => {
    try {
        const { consent } = req.body;

        if (!consent || typeof consent !== 'object') {
            return res.status(400).json({ success: false, error: 'Invalid consent settings' });
        }

        const updatedConsent = {
            ...consent,
            consentTimestamp: new Date(),
            consentVersion: '1.0',
        };

        await collections.users.doc(req.user.uid).update({
            consent: updatedConsent,
        });

        // Log consent update
        await collections.auditLogs.add({
            action: 'consent_updated',
            userId: req.user.uid,
            timestamp: new Date(),
            changes: Object.keys(consent),
        });

        res.json({
            success: true,
            message: 'Consent settings updated',
            data: { consent: updatedConsent },
        });
    } catch (error) {
        console.error('Consent update error:', error);
        res.status(500).json({ success: false, error: 'Failed to update consent' });
    }
});

// Logout (invalidate token - client should remove token)
router.post('/logout', verifyToken, async (req, res) => {
    try {
        // Log logout
        await collections.auditLogs.add({
            action: 'user_logout',
            userId: req.user.uid,
            timestamp: new Date(),
        });

        res.json({ success: true, message: 'Logged out successfully' });
    } catch (error) {
        console.error('Logout error:', error);
        res.status(500).json({ success: false, error: 'Logout failed' });
    }
});

// Request password reset
router.post('/forgot-password', async (req, res) => {
    try {
        const { email } = req.body;

        // Generate reset token (in production, send via email)
        const resetToken = generateSecureToken();

        // Store reset token with expiry
        const usersSnapshot = await collections.users
            .where('email', '==', encrypt(email))
            .limit(1)
            .get();

        if (!usersSnapshot.empty) {
            const userDoc = usersSnapshot.docs[0];
            await collections.users.doc(userDoc.id).update({
                resetToken: encrypt(resetToken),
                resetTokenExpiry: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
            });
        }

        // Always return success to prevent email enumeration
        res.json({
            success: true,
            message: 'If an account exists with this email, a reset link will be sent.',
        });
    } catch (error) {
        console.error('Forgot password error:', error);
        res.status(500).json({ success: false, error: 'Failed to process request' });
    }
});

// Delete account
router.delete('/account', verifyToken, async (req, res) => {
    try {
        const { confirmDelete } = req.body;

        if (confirmDelete !== 'DELETE') {
            return res.status(400).json({
                success: false,
                error: 'Please confirm deletion by sending confirmDelete: "DELETE"'
            });
        }

        // Delete user data from Firestore
        await collections.users.doc(req.user.uid).delete();

        // Delete related data
        const sessionsSnapshot = await collections.sessions.where('userId', '==', req.user.uid).get();
        const batch = collections.users.firestore.batch();
        sessionsSnapshot.forEach(doc => batch.delete(doc.ref));
        await batch.commit();

        // Delete Firebase Auth user
        await auth.deleteUser(req.user.uid);

        // Log deletion
        await collections.auditLogs.add({
            action: 'account_deleted',
            timestamp: new Date(),
        });

        res.json({ success: true, message: 'Account deleted successfully' });
    } catch (error) {
        console.error('Account deletion error:', error);
        res.status(500).json({ success: false, error: 'Failed to delete account' });
    }
});

module.exports = router;
