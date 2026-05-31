const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const Database = require('./models/Database');
const { AncientHydraulicEngine } = require('../hydraulic-engine');
const { logger, requestLogger, errorHandler, notFoundHandler, rateLimiter } = require('./middleware/logger');

const simulationRoutes = require('./routes/simulation');
const profilesRoutes = require('./routes/profiles');
const analysisRoutes = require('./routes/analysis');
const maintenanceRoutes = require('./routes/maintenance');

const db = new Database();
let engine = null;
let app = null;

const systemState = {
    session_id: Date.now(),
    sequence_number: 0,
    total_irrigation_volume: 0,
    total_operation_hours: 0,
    last_calculation_time: Date.now(),
    current_wheel_speed: 10,
    current_channel_width: 1.5,
    wheel_profile_id: 1,
    channel_profile_id: 1
};

async function initEngine() {
    const wheel = await db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [systemState.wheel_profile_id]);
    const channel = await db.get('SELECT * FROM channel_profiles WHERE id = ?', [systemState.channel_profile_id]);
    const params = await db.get('SELECT * FROM hydraulic_params WHERE is_active = 1 ORDER BY id DESC LIMIT 1');

    if (!wheel || !channel) {
        throw new Error('无法加载水车或渠道档案');
    }

    engine = new AncientHydraulicEngine({
        wheelRadius: wheel.wheel_radius,
        bucketCount: wheel.bucket_count,
        bucketVolume: wheel.bucket_volume,
        criticalSpeed: wheel.critical_speed,
        channelDepth: channel.channel_depth,
        channelSlope: channel.channel_slope,
        gravity: params?.gravity || 9.81,
        waterDensity: params?.water_density || 1000,
        sedimentConcentration: params?.sediment_concentration || 0.5
    });

    logger.info('古代水利引擎初始化完成', {
        wheel: wheel.name,
        channel: channel.name,
        wheel_radius: wheel.wheel_radius,
        critical_speed: wheel.critical_speed
    });
}

async function loadSystemState() {
    const state = await db.get('SELECT * FROM system_state ORDER BY id DESC LIMIT 1');
    if (state) {
        systemState.total_irrigation_volume = state.total_irrigation_volume || 0;
        systemState.total_operation_hours = state.total_operation_hours || 0;
        systemState.wheel_profile_id = state.current_wheel_profile_id || 1;
        systemState.channel_profile_id = state.current_channel_profile_id || 1;
        
        if (engine && engine.sediment) {
            engine.sediment.loadState(state.sediment_thickness || 0);
        }
    }
    logger.info('系统状态已加载', {
        total_volume: systemState.total_irrigation_volume,
        total_hours: systemState.total_operation_hours,
        sediment_thickness: engine?.sediment?.thickness || 0
    });
}

async function startServer() {
    try {
        logger.info('正在启动古代水车灌溉模拟系统...');
        
        await db.connect();
        await db.initTables();
        await initEngine();
        await loadSystemState();

        app = express();
        const PORT = process.env.PORT || 8080;
        const NODE_ENV = process.env.NODE_ENV || 'development';

        app.set('trust proxy', true);
        
        app.use(cors());
        app.use(express.json({ limit: '10mb' }));
        app.use(express.urlencoded({ extended: true }));
        app.use(requestLogger);
        
        if (NODE_ENV === 'production') {
            app.use(rateLimiter(60000, 100));
        }

        app.use(express.static(path.join(__dirname, '..', 'public')));

        app.get('/api/health', (req, res) => {
            res.json({
                success: true,
                status: 'running',
                timestamp: new Date().toISOString(),
                version: require('../package.json').version,
                environment: NODE_ENV,
                database: db.connected ? 'connected' : 'disconnected',
                session_id: systemState.session_id
            });
        });

        app.use('/api/simulation', simulationRoutes(db, engine, systemState));
        app.use('/api/profiles', profilesRoutes(db, engine, systemState));
        app.use('/api/analysis', analysisRoutes(db, engine, systemState));
        app.use('/api/maintenance', maintenanceRoutes(db, systemState));

        app.get('/api', (req, res) => {
            res.json({
                name: '古代水车灌溉模拟系统 API',
                version: require('../package.json').version,
                description: '基于Node.js和SQLite的古代水利工程模拟系统',
                endpoints: {
                    simulation: '/api/simulation',
                    profiles: '/api/profiles',
                    analysis: '/api/analysis',
                    maintenance: '/api/maintenance'
                },
                docs: '访问 / 查看前端界面'
            });
        });

        app.use(notFoundHandler);
        app.use(errorHandler);

        const server = app.listen(PORT, () => {
            logger.info('✅ 古代水车灌溉模拟系统启动成功', {
                port: PORT,
                url: `http://localhost:${PORT}`,
                environment: NODE_ENV,
                session_id: systemState.session_id
            });
            console.log(`\n╔══════════════════════════════════════════════════════════════╗`);
            console.log(`║                                                              ║`);
            console.log(`║   🏛️  古代水车灌溉模拟系统 v${require('../package.json').version}                ║`);
            console.log(`║                                                              ║`);
            console.log(`║   🚀 服务器运行在: http://localhost:${PORT}                   ║`);
            console.log(`║   📊 API文档: http://localhost:${PORT}/api                   ║`);
            console.log(`║   🔧 环境: ${NODE_ENV.padEnd(33)}║`);
            console.log(`║   🆔 会话ID: ${systemState.session_id.toString().padEnd(33)}║`);
            console.log(`║                                                              ║`);
            console.log(`╚══════════════════════════════════════════════════════════════╝\n`);
        });

        process.on('SIGTERM', async () => {
            logger.info('收到SIGTERM信号，正在优雅关闭...');
            await shutdown(server);
        });

        process.on('SIGINT', async () => {
            logger.info('收到SIGINT信号，正在优雅关闭...');
            await shutdown(server);
        });

        process.on('unhandledRejection', (reason, promise) => {
            logger.error('未处理的Promise拒绝', { reason, promise });
        });

        process.on('uncaughtException', (err) => {
            logger.error('未捕获的异常', { error: err.message, stack: err.stack });
            shutdown(server, 1);
        });

    } catch (error) {
        logger.error('系统启动失败', { error: error.message, stack: error.stack });
        console.error('❌ 系统启动失败:', error);
        process.exit(1);
    }
}

async function shutdown(server, exitCode = 0) {
    try {
        logger.info('正在保存系统状态...');
        
        await db.run(
            `UPDATE system_state SET total_irrigation_volume=?, total_operation_hours=?, 
                sediment_thickness=?, last_calculation_time=?
             WHERE id=(SELECT id FROM system_state ORDER BY id DESC LIMIT 1)`,
            [
                systemState.total_irrigation_volume,
                systemState.total_operation_hours,
                engine?.sediment?.thickness || 0,
                new Date().toISOString()
            ]
        );

        await db.close();
        logger.info('数据库连接已关闭');

        server.close(() => {
            logger.info('HTTP服务器已关闭');
            logger.info('系统已优雅关闭');
            process.exit(exitCode);
        });

        setTimeout(() => {
            logger.warn('强制关闭超时，直接退出');
            process.exit(exitCode);
        }, 10000);

    } catch (error) {
        logger.error('关闭过程中出错', { error: error.message });
        process.exit(1);
    }
}

if (require.main === module) {
    startServer();
}

module.exports = { app, startServer, db, engine, systemState };
