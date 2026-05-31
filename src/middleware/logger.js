const fs = require('fs');
const path = require('path');

const LOG_DIR = path.join(process.cwd(), 'logs');
if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
}

const getLogFile = () => {
    const date = new Date().toISOString().split('T')[0];
    return path.join(LOG_DIR, `app-${date}.log`);
};

const formatLog = (level, message, data = null) => {
    const timestamp = new Date().toISOString();
    const logEntry = {
        timestamp,
        level,
        message,
        data
    };
    return JSON.stringify(logEntry);
};

const logger = {
    info: (message, data = null) => {
        const log = formatLog('INFO', message, data);
        console.log(`[INFO] ${message}`, data || '');
        fs.appendFileSync(getLogFile(), log + '\n');
    },
    warn: (message, data = null) => {
        const log = formatLog('WARN', message, data);
        console.warn(`[WARN] ${message}`, data || '');
        fs.appendFileSync(getLogFile(), log + '\n');
    },
    error: (message, data = null) => {
        const log = formatLog('ERROR', message, data);
        console.error(`[ERROR] ${message}`, data || '');
        fs.appendFileSync(getLogFile(), log + '\n');
    },
    debug: (message, data = null) => {
        if (process.env.DEBUG === 'true') {
            const log = formatLog('DEBUG', message, data);
            console.debug(`[DEBUG] ${message}`, data || '');
            fs.appendFileSync(getLogFile(), log + '\n');
        }
    }
};

const requestLogger = (req, res, next) => {
    const startTime = Date.now();
    const requestData = {
        method: req.method,
        url: req.originalUrl,
        ip: req.ip,
        userAgent: req.get('User-Agent')
    };

    logger.info(`API请求开始: ${req.method} ${req.originalUrl}`, requestData);

    res.on('finish', () => {
        const duration = Date.now() - startTime;
        const responseData = {
            statusCode: res.statusCode,
            durationMs: duration
        };
        logger.info(`API请求完成: ${req.method} ${req.originalUrl}`, { ...requestData, ...responseData });
    });

    next();
};

const errorHandler = (err, req, res, next) => {
    logger.error(`API错误: ${req.method} ${req.originalUrl}`, {
        error: err.message,
        stack: err.stack,
        url: req.originalUrl,
        method: req.method
    });

    res.status(500).json({
        success: false,
        error: '服务器内部错误',
        message: process.env.NODE_ENV === 'development' ? err.message : '请联系管理员'
    });
};

const notFoundHandler = (req, res) => {
    logger.warn(`API路由未找到: ${req.method} ${req.originalUrl}`, {
        url: req.originalUrl,
        method: req.method
    });

    res.status(404).json({
        success: false,
        error: 'API路由不存在',
        available_endpoints: {
            simulation: [
                'GET /api/simulation/calculate',
                'POST /api/simulation/snapshot',
                'GET /api/simulation/snapshots',
                'GET /api/simulation/snapshots/timeseries',
                'GET /api/simulation/sessions',
                'POST /api/simulation/new_session',
                'GET /api/simulation/flow_curve',
                'POST /api/simulation/flow_curve/save',
                'GET /api/simulation/flow_curves',
                'GET /api/simulation/state',
                'POST /api/simulation/clear_sediment'
            ],
            profiles: [
                'GET /api/profiles/waterwheels',
                'GET /api/profiles/waterwheels/:id',
                'POST /api/profiles/waterwheels',
                'GET /api/profiles/channels',
                'GET /api/profiles/channels/:id',
                'POST /api/profiles/channels',
                'POST /api/profiles/select',
                'GET /api/profiles/current',
                'GET /api/profiles/params',
                'PUT /api/profiles/params'
            ],
            analysis: [
                'GET /api/analysis/predict',
                'GET /api/analysis/benefit',
                'GET /api/analysis/compare',
                'GET /api/analysis/historical',
                'GET /api/analysis/maintenance',
                'GET /api/analysis/efficiency_curve',
                'GET /api/analysis/sediment_impact',
                'GET /api/analysis/report'
            ],
            maintenance: [
                'GET /api/maintenance/records',
                'POST /api/maintenance/records',
                'GET /api/maintenance/schedule'
            ]
        }
    });
};

const validateParams = (schema) => {
    return (req, res, next) => {
        const params = { ...req.query, ...req.body, ...req.params };
        const errors = [];

        for (const [key, rules] of Object.entries(schema)) {
            const value = params[key];
            
            if (rules.required && (value === undefined || value === null || value === '')) {
                errors.push(`参数 ${key} 是必填的`);
                continue;
            }

            if (value !== undefined && value !== null && value !== '') {
                if (rules.type === 'number' && isNaN(parseFloat(value))) {
                    errors.push(`参数 ${key} 必须是数字`);
                }
                if (rules.type === 'integer' && (!Number.isInteger(parseFloat(value)))) {
                    errors.push(`参数 ${key} 必须是整数`);
                }
                if (rules.min !== undefined && parseFloat(value) < rules.min) {
                    errors.push(`参数 ${key} 不能小于 ${rules.min}`);
                }
                if (rules.max !== undefined && parseFloat(value) > rules.max) {
                    errors.push(`参数 ${key} 不能大于 ${rules.max}`);
                }
            }
        }

        if (errors.length > 0) {
            logger.warn(`参数验证失败: ${req.method} ${req.originalUrl}`, { errors });
            return res.status(400).json({
                success: false,
                error: '参数验证失败',
                errors
            });
        }

        next();
    };
};

const rateLimiter = (windowMs = 60000, maxRequests = 100) => {
    const requests = new Map();

    return (req, res, next) => {
        const key = req.ip;
        const now = Date.now();
        
        if (!requests.has(key)) {
            requests.set(key, []);
        }

        const userRequests = requests.get(key).filter(time => now - time < windowMs);
        userRequests.push(now);
        requests.set(key, userRequests);

        if (userRequests.length > maxRequests) {
            logger.warn(`请求频率超限: ${key}`, {
                requests: userRequests.length,
                windowMs
            });
            return res.status(429).json({
                success: false,
                error: '请求频率超限',
                message: `请在 ${windowMs / 1000} 秒后重试`
            });
        }

        next();
    };
};

module.exports = {
    logger,
    requestLogger,
    errorHandler,
    notFoundHandler,
    validateParams,
    rateLimiter
};
