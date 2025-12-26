const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

// Uploads directory
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

// Ensure directories exist
const ensureDir = (dir) => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
};

// Initialize directories
ensureDir(path.join(UPLOADS_DIR, 'audio'));
ensureDir(path.join(UPLOADS_DIR, 'video'));

// Save file locally
const saveFile = async (buffer, type, userId, sessionId) => {
    const dir = path.join(UPLOADS_DIR, type, userId);
    ensureDir(dir);

    const filename = `${sessionId}_${Date.now()}_${uuidv4()}.webm`;
    const filepath = path.join(dir, filename);

    await fs.promises.writeFile(filepath, buffer);

    return {
        success: true,
        path: filepath,
        relativePath: path.join(type, userId, filename),
        filename,
        expiresAt: new Date(Date.now() + 35 * 24 * 60 * 60 * 1000).toISOString(),
    };
};

// Get file
const getFile = async (relativePath) => {
    const filepath = path.join(UPLOADS_DIR, relativePath);

    if (!fs.existsSync(filepath)) {
        return { success: false, error: 'File not found' };
    }

    const buffer = await fs.promises.readFile(filepath);
    return {
        success: true,
        buffer,
        path: filepath,
    };
};

// Delete file
const deleteFile = async (relativePath) => {
    const filepath = path.join(UPLOADS_DIR, relativePath);

    if (fs.existsSync(filepath)) {
        await fs.promises.unlink(filepath);
        return { success: true };
    }

    return { success: false, error: 'File not found' };
};

// List files for a user/session
const listFiles = async (type, userId, sessionId = null) => {
    const dir = path.join(UPLOADS_DIR, type, userId);

    if (!fs.existsSync(dir)) {
        return { success: true, files: [] };
    }

    let files = await fs.promises.readdir(dir);

    if (sessionId) {
        files = files.filter(f => f.startsWith(sessionId));
    }

    const fileDetails = await Promise.all(
        files.map(async (filename) => {
            const filepath = path.join(dir, filename);
            const stats = await fs.promises.stat(filepath);
            return {
                filename,
                relativePath: path.join(type, userId, filename),
                size: stats.size,
                createdAt: stats.birthtime,
                modifiedAt: stats.mtime,
            };
        })
    );

    return { success: true, files: fileDetails };
};

// Cleanup expired files (call this from cron job)
const cleanupExpiredFiles = async (retentionDays = 35) => {
    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    let deletedCount = 0;

    for (const type of ['audio', 'video']) {
        const typeDir = path.join(UPLOADS_DIR, type);

        if (!fs.existsSync(typeDir)) continue;

        const userDirs = await fs.promises.readdir(typeDir);

        for (const userId of userDirs) {
            const userDir = path.join(typeDir, userId);
            const stats = await fs.promises.stat(userDir);

            if (!stats.isDirectory()) continue;

            const files = await fs.promises.readdir(userDir);

            for (const filename of files) {
                const filepath = path.join(userDir, filename);
                const fileStats = await fs.promises.stat(filepath);

                if (fileStats.mtime < cutoffDate) {
                    await fs.promises.unlink(filepath);
                    deletedCount++;
                }
            }
        }
    }

    return { deletedCount };
};

// Delete all files for a user
const deleteUserFiles = async (userId) => {
    let deletedCount = 0;

    for (const type of ['audio', 'video']) {
        const userDir = path.join(UPLOADS_DIR, type, userId);

        if (fs.existsSync(userDir)) {
            const files = await fs.promises.readdir(userDir);

            for (const filename of files) {
                await fs.promises.unlink(path.join(userDir, filename));
                deletedCount++;
            }

            await fs.promises.rmdir(userDir);
        }
    }

    return { success: true, deletedCount };
};

module.exports = {
    saveFile,
    getFile,
    deleteFile,
    listFiles,
    cleanupExpiredFiles,
    deleteUserFiles,
    UPLOADS_DIR,
};
