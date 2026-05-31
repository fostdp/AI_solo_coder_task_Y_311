const express = require('express');
const router = express.Router();

module.exports = (db, engine, systemState) => {
    router.get('/calculate', async (req, res) => {
        try {
            const wheelSpeed = parseFloat(req.query.wheel_speed) || 1.0;
            const channelWidth = parseFloat(req.query.channel_width) || 1.5;
            const sedimentThickness = req.query.sediment_thickness !== undefined 
                ? parseFloat(req.query.sediment_thickness) 
                : undefined;

            systemState.current_wheel_speed = wheelSpeed;
            systemState.current_channel_width = channelWidth;

            const now = Date.now();
            const dt = (now - systemState.last_calculation_time) / 1000;
            systemState.last_calculation_time = now;

            const result = engine.calculate(
                wheelSpeed, 
                channelWidth, 
                sedimentThickness, 
                sedimentThickness === undefined && dt > 0 && dt < 3600 ? dt : 0
            );

            systemState.total_irrigation_volume += result.flow_rate * (dt > 0 && dt < 3600 ? dt : 0);
            systemState.total_operation_hours += (dt > 0 && dt < 3600 ? dt : 0) / 3600;

            result.total_irrigation_volume = systemState.total_irrigation_volume;
            result.total_operation_hours = systemState.total_operation_hours;
            result.water_level = 0.3 + Math.random() * 0.1;

            const curveOptimal = engine.flowCurve.computeCurve(
                channelWidth, 
                result.sediment_thickness, 
                wheelSpeed, 
                wheelSpeed, 
                1
            );
            result.optimal_speed = curveOptimal.optimal_speed;

            res.json(result);
        } catch (error) {
            console.error('计算错误:', error);
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/snapshot', async (req, res) => {
        try {
            systemState.sequence_number++;
            const d = req.body;

            const result = await db.run(`INSERT INTO irrigation_snapshots
                (session_id, sequence_number, wheel_profile_id, channel_profile_id, wheel_speed, channel_width, 
                 flow_rate, efficiency, water_lifted, power_output, water_level, channel_flow, 
                 filling_efficiency, sediment_thickness, effective_depth, total_irrigation_volume, 
                 total_operation_hours, speed_status, sediment_severity, optimal_speed)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [systemState.session_id, systemState.sequence_number, 
                 systemState.wheel_profile_id, systemState.channel_profile_id,
                 d.wheel_speed, d.channel_width, d.flow_rate, d.efficiency, 
                 d.water_lifted, d.power_output, d.water_level, d.channel_flow,
                 d.filling_efficiency, d.sediment_thickness, d.effective_depth,
                 d.total_irrigation_volume, d.total_operation_hours, 
                 d.speed_status, d.sediment_severity, d.optimal_speed]
            );

            await db.run(`UPDATE system_state 
                SET total_irrigation_volume=?, total_operation_hours=?, sediment_thickness=?, 
                    last_calculation_time=?, current_wheel_profile_id=?, current_channel_profile_id=?
                WHERE id=(SELECT id FROM system_state ORDER BY id DESC LIMIT 1)`,
                [systemState.total_irrigation_volume, systemState.total_operation_hours, 
                 engine.sediment.thickness, new Date().toISOString(),
                 systemState.wheel_profile_id, systemState.channel_profile_id]
            );

            res.json({ 
                success: true, 
                id: result.lastID,
                sequence_number: systemState.sequence_number
            });
        } catch (error) {
            console.error('保存快照错误:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.get('/snapshots', async (req, res) => {
        try {
            const limit = req.query.limit || 50;
            const rows = await db.all(
                'SELECT * FROM irrigation_snapshots ORDER BY timestamp DESC LIMIT ?', 
                [limit]
            );
            res.json(rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/snapshots/timeseries', async (req, res) => {
        try {
            const sessionId = req.query.session_id || systemState.session_id;
            const limit = req.query.limit || 100;
            
            const rows = await db.all(
                `SELECT id, sequence_number, timestamp, wheel_speed, channel_width,
                    flow_rate, efficiency, water_lifted, power_output,
                    filling_efficiency, sediment_thickness, total_irrigation_volume, 
                    total_operation_hours, speed_status, sediment_severity
                 FROM irrigation_snapshots WHERE session_id=? ORDER BY sequence_number ASC LIMIT ?`,
                [sessionId, limit]
            );

            const flowCurve = rows.map(s => ({
                seq: s.sequence_number,
                time: s.timestamp,
                flow_rate: s.flow_rate,
                wheel_speed: s.wheel_speed,
                efficiency: s.efficiency,
                sediment: s.sediment_thickness,
                total_volume: s.total_irrigation_volume,
                speed_status: s.speed_status,
                sediment_severity: s.sediment_severity
            }));

            const stats = rows.length > 0 ? {
                avg_flow: rows.reduce((s, r) => s + r.flow_rate, 0) / rows.length,
                max_flow: Math.max(...rows.map(r => r.flow_rate)),
                min_flow: Math.min(...rows.map(r => r.flow_rate)),
                avg_efficiency: rows.reduce((s, r) => s + r.efficiency, 0) / rows.length,
                total_volume: rows[rows.length - 1].total_irrigation_volume,
                total_hours: rows[rows.length - 1].total_operation_hours,
                data_points: rows.length
            } : null;

            res.json({ 
                session_id: sessionId, 
                flow_curve: flowCurve, 
                statistics: stats 
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/sessions', async (req, res) => {
        try {
            const rows = await db.all(
                `SELECT session_id, MIN(timestamp) as start_time, MAX(timestamp) as end_time,
                    COUNT(*) as snapshot_count, MAX(total_irrigation_volume) as total_volume, 
                    AVG(efficiency) as avg_efficiency, MAX(sediment_thickness) as max_sediment
                 FROM irrigation_snapshots GROUP BY session_id ORDER BY start_time DESC LIMIT 20`
            );
            res.json(rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/new_session', async (req, res) => {
        try {
            const oldSessionId = systemState.session_id;
            
            await db.run(`UPDATE irrigation_snapshots 
                SET total_irrigation_volume = ?, total_operation_hours = ?
                WHERE session_id = ? AND id = (
                    SELECT id FROM irrigation_snapshots 
                    WHERE session_id = ? ORDER BY id DESC LIMIT 1
                )`,
                [systemState.total_irrigation_volume, systemState.total_operation_hours, 
                 oldSessionId, oldSessionId]
            );

            systemState.session_id = Date.now();
            systemState.sequence_number = 0;
            systemState.total_irrigation_volume = 0;
            systemState.total_operation_hours = 0;
            engine.sediment.clear();

            res.json({ 
                success: true, 
                session_id: systemState.session_id, 
                message: '新会话已开始'
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/flow_curve', async (req, res) => {
        try {
            const channelWidth = parseFloat(req.query.channel_width) || 1.5;
            const sedimentThickness = parseFloat(req.query.sediment_thickness) || engine.sediment.thickness;
            const speedMin = parseFloat(req.query.speed_min) || 0;
            const speedMax = parseFloat(req.query.speed_max) || 30;
            const steps = parseInt(req.query.steps) || 31;

            const curve = engine.flowCurve.computeCurve(
                channelWidth, sedimentThickness, speedMin, speedMax, steps
            );
            res.json(curve);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/flow_curve/save', async (req, res) => {
        try {
            const { channel_width, sediment_thickness, curve_data, optimal_speed, max_flow } = req.body;
            
            const result = await db.run(
                `INSERT INTO flow_curves (session_id, wheel_profile_id, channel_profile_id,
                    channel_width, sediment_thickness, curve_data, optimal_speed, max_flow)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [systemState.session_id, systemState.wheel_profile_id, systemState.channel_profile_id,
                 channel_width, sediment_thickness, JSON.stringify(curve_data), optimal_speed, max_flow]
            );
            
            res.json({ success: true, id: result.lastID });
        } catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.get('/flow_curves', async (req, res) => {
        try {
            const rows = await db.all(
                'SELECT * FROM flow_curves ORDER BY computed_at DESC LIMIT 20'
            );
            rows.forEach(r => { 
                try { r.curve_data = JSON.parse(r.curve_data); } catch(e){} 
            });
            res.json(rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/state', (req, res) => {
        res.json({
            session_id: systemState.session_id,
            sequence_number: systemState.sequence_number,
            total_irrigation_volume: systemState.total_irrigation_volume,
            total_operation_hours: systemState.total_operation_hours,
            sediment_thickness: engine.sediment.thickness,
            current_wheel_speed: systemState.current_wheel_speed,
            current_channel_width: systemState.current_channel_width,
            sediment_severity: engine.sediment.severity(),
            wheel_profile_id: systemState.wheel_profile_id,
            channel_profile_id: systemState.channel_profile_id
        });
    });

    router.post('/clear_sediment', async (req, res) => {
        try {
            const sedimentBefore = engine.sediment.thickness;
            engine.sediment.clear();
            
            await db.run(
                `INSERT INTO maintenance_records 
                    (channel_id, maintenance_type, description, sediment_before, sediment_after, cost, performed_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [systemState.channel_profile_id, 'routine_cleaning', '渠道清淤作业', 
                 sedimentBefore, 0, 500, '系统自动']
            );

            await db.run(
                `UPDATE system_state SET sediment_thickness=0 
                 WHERE id=(SELECT id FROM system_state ORDER BY id DESC LIMIT 1)`
            );
            
            res.json({ 
                success: true, 
                message: '渠道清淤完成', 
                new_sediment_thickness: 0,
                sediment_removed: sedimentBefore
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    return router;
};
