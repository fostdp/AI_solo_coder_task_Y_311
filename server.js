const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { AncientHydraulicEngine } = require('./hydraulic-engine');

const app = express();
const PORT = 8080;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('waterwheel.db');

const engine = new AncientHydraulicEngine({
    wheelRadius: 2.0,
    bucketCount: 8,
    bucketVolume: 0.05,
    channelDepth: 0.8,
    channelSlope: 0.001,
    gravity: 9.81,
    waterDensity: 1000,
    sedimentConcentration: 0.5,
    criticalSpeed: 15
});

let systemState = {
    session_id: Date.now(),
    sequence_number: 0,
    total_irrigation_volume: 0,
    total_operation_hours: 0,
    last_calculation_time: Date.now(),
    current_wheel_speed: 10,
    current_channel_width: 1.5
};

db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS hydraulic_params (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wheel_radius REAL DEFAULT 2.0,
        bucket_count INTEGER DEFAULT 8,
        bucket_volume REAL DEFAULT 0.05,
        channel_depth REAL DEFAULT 0.8,
        channel_slope REAL DEFAULT 0.001,
        gravity REAL DEFAULT 9.81,
        water_density REAL DEFAULT 1000,
        sediment_concentration REAL DEFAULT 0.5,
        critical_speed REAL DEFAULT 15,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS irrigation_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER,
        sequence_number INTEGER,
        wheel_speed REAL,
        channel_width REAL,
        flow_rate REAL,
        efficiency REAL,
        water_lifted REAL,
        power_output REAL,
        water_level REAL,
        channel_flow REAL,
        filling_efficiency REAL,
        sediment_thickness REAL,
        effective_depth REAL,
        total_irrigation_volume REAL,
        total_operation_hours REAL,
        speed_status TEXT,
        sediment_severity TEXT,
        optimal_speed REAL,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS system_state (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        total_irrigation_volume REAL DEFAULT 0,
        total_operation_hours REAL DEFAULT 0,
        sediment_thickness REAL DEFAULT 0,
        last_calculation_time DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS flow_curves (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER,
        channel_width REAL,
        sediment_thickness REAL,
        curve_data TEXT,
        optimal_speed REAL,
        max_flow REAL,
        computed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.get('SELECT COUNT(*) as count FROM hydraulic_params', (err, row) => {
        if (row.count === 0) {
            db.run(`INSERT INTO hydraulic_params (wheel_radius, bucket_count, bucket_volume, channel_depth, channel_slope, sediment_concentration, critical_speed)
                VALUES (2.0, 8, 0.05, 0.8, 0.001, 0.5, 15)`);
        }
    });

    db.get('SELECT COUNT(*) as count FROM system_state', (err, row) => {
        if (row.count === 0) {
            db.run(`INSERT INTO system_state (total_irrigation_volume, total_operation_hours, sediment_thickness) VALUES (0, 0, 0)`);
        } else {
            db.get('SELECT * FROM system_state ORDER BY id DESC LIMIT 1', (err, state) => {
                if (state) {
                    systemState.total_irrigation_volume = state.total_irrigation_volume || 0;
                    systemState.total_operation_hours = state.total_operation_hours || 0;
                    engine.sediment.loadState(state.sediment_thickness || 0);
                }
            });
        }
    });
});

app.get('/api/params', (req, res) => {
    db.get('SELECT * FROM hydraulic_params ORDER BY id DESC LIMIT 1', (err, params) => {
        res.json(params);
    });
});

app.put('/api/params', (req, res) => {
    const { wheel_radius, bucket_count, bucket_volume, channel_depth, channel_slope, sediment_concentration, critical_speed } = req.body;
    db.run(`UPDATE hydraulic_params SET wheel_radius=?, bucket_count=?, bucket_volume=?, channel_depth=?, channel_slope=?, sediment_concentration=?, critical_speed=?
        WHERE id=(SELECT id FROM hydraulic_params ORDER BY id DESC LIMIT 1)`,
        [wheel_radius, bucket_count, bucket_volume, channel_depth, channel_slope, sediment_concentration, critical_speed],
        function (err) { res.json({ success: true }); }
    );
});

app.get('/api/calculate', (req, res) => {
    const wheelSpeed = parseFloat(req.query.wheel_speed) || 1.0;
    const channelWidth = parseFloat(req.query.channel_width) || 1.5;

    systemState.current_wheel_speed = wheelSpeed;
    systemState.current_channel_width = channelWidth;

    const now = Date.now();
    const dt = (now - systemState.last_calculation_time) / 1000;
    systemState.last_calculation_time = now;

    const result = engine.calculate(wheelSpeed, channelWidth, undefined, dt > 0 && dt < 3600 ? dt : 0);

    systemState.total_irrigation_volume += result.flow_rate * (dt > 0 && dt < 3600 ? dt : 0);
    systemState.total_operation_hours += (dt > 0 && dt < 3600 ? dt : 0) / 3600;

    result.total_irrigation_volume = systemState.total_irrigation_volume;
    result.total_operation_hours = systemState.total_operation_hours;
    result.water_level = 0.3 + Math.random() * 0.1;

    const curveOptimal = engine.flowCurve.computeCurve(channelWidth, result.sediment_thickness, wheelSpeed, wheelSpeed, 1);
    result.optimal_speed = curveOptimal.optimal_speed;

    res.json(result);
});

app.post('/api/snapshot', (req, res) => {
    systemState.sequence_number++;
    const d = req.body;

    db.run(`INSERT INTO irrigation_snapshots
        (session_id, sequence_number, wheel_speed, channel_width, flow_rate, efficiency, water_lifted, power_output,
         water_level, channel_flow, filling_efficiency, sediment_thickness, effective_depth,
         total_irrigation_volume, total_operation_hours, speed_status, sediment_severity, optimal_speed)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [systemState.session_id, systemState.sequence_number,
         d.wheel_speed, d.channel_width, d.flow_rate, d.efficiency, d.water_lifted, d.power_output,
         d.water_level, d.channel_flow, d.filling_efficiency, d.sediment_thickness, d.effective_depth,
         d.total_irrigation_volume, d.total_operation_hours, d.speed_status, d.sediment_severity, d.optimal_speed],
        function (err) {
            if (err) {
                console.error(err);
                return res.json({ success: false, error: err.message });
            }
            db.run(`UPDATE system_state SET total_irrigation_volume=?, total_operation_hours=?, sediment_thickness=?, last_calculation_time=?
                WHERE id=(SELECT id FROM system_state ORDER BY id DESC LIMIT 1)`,
                [systemState.total_irrigation_volume, systemState.total_operation_hours, engine.sediment.thickness, new Date().toISOString()]);
            res.json({ success: true, id: this.lastID });
        }
    );
});

app.get('/api/snapshots', (req, res) => {
    const limit = req.query.limit || 50;
    db.all('SELECT * FROM irrigation_snapshots ORDER BY timestamp DESC LIMIT ?', [limit], (err, rows) => {
        res.json(rows);
    });
});

app.get('/api/snapshots/timeseries', (req, res) => {
    const sessionId = req.query.session_id || systemState.session_id;
    const limit = req.query.limit || 100;
    db.all(`SELECT id, sequence_number, timestamp, wheel_speed, channel_width,
              flow_rate, efficiency, water_lifted, power_output,
              filling_efficiency, sediment_thickness, total_irrigation_volume, total_operation_hours
            FROM irrigation_snapshots WHERE session_id=? ORDER BY sequence_number ASC LIMIT ?`,
        [sessionId, limit],
        (err, rows) => {
            if (err) return res.json({ error: err.message });
            const flowCurve = rows.map(s => ({
                seq: s.sequence_number,
                time: s.timestamp,
                flow_rate: s.flow_rate,
                wheel_speed: s.wheel_speed,
                efficiency: s.efficiency,
                sediment: s.sediment_thickness,
                total_volume: s.total_irrigation_volume
            }));
            const stats = rows.length > 0 ? {
                avg_flow: rows.reduce((s, r) => s + r.flow_rate, 0) / rows.length,
                max_flow: Math.max(...rows.map(r => r.flow_rate)),
                min_flow: Math.min(...rows.map(r => r.flow_rate)),
                avg_efficiency: rows.reduce((s, r) => s + r.efficiency, 0) / rows.length,
                total_volume: rows[rows.length - 1].total_irrigation_volume,
                data_points: rows.length
            } : null;
            res.json({ session_id: sessionId, flow_curve: flowCurve, statistics: stats });
        }
    );
});

app.get('/api/sessions', (req, res) => {
    db.all(`SELECT session_id, MIN(timestamp) as start_time, MAX(timestamp) as end_time,
              COUNT(*) as snapshot_count, MAX(total_irrigation_volume) as total_volume, AVG(efficiency) as avg_efficiency
            FROM irrigation_snapshots GROUP BY session_id ORDER BY start_time DESC LIMIT 20`,
        (err, rows) => { res.json(rows); }
    );
});

app.get('/api/flow_curve', (req, res) => {
    const channelWidth = parseFloat(req.query.channel_width) || 1.5;
    const sedimentThickness = parseFloat(req.query.sediment_thickness) || engine.sediment.thickness;
    const speedMin = parseFloat(req.query.speed_min) || 0;
    const speedMax = parseFloat(req.query.speed_max) || 30;
    const steps = parseInt(req.query.steps) || 31;

    const curve = engine.flowCurve.computeCurve(channelWidth, sedimentThickness, speedMin, speedMax, steps);
    res.json(curve);
});

app.post('/api/flow_curve/save', (req, res) => {
    const { channel_width, sediment_thickness, curve_data, optimal_speed, max_flow } = req.body;
    db.run(`INSERT INTO flow_curves (session_id, channel_width, sediment_thickness, curve_data, optimal_speed, max_flow)
            VALUES (?,?,?,?,?,?)`,
        [systemState.session_id, channel_width, sediment_thickness, JSON.stringify(curve_data), optimal_speed, max_flow],
        function (err) {
            if (err) return res.json({ success: false, error: err.message });
            res.json({ success: true, id: this.lastID });
        }
    );
});

app.get('/api/flow_curves', (req, res) => {
    db.all('SELECT * FROM flow_curves ORDER BY computed_at DESC LIMIT 20', (err, rows) => {
        rows.forEach(r => { try { r.curve_data = JSON.parse(r.curve_data); } catch(e){} });
        res.json(rows);
    });
});

app.post('/api/clear_sediment', (req, res) => {
    engine.sediment.clear();
    db.run(`UPDATE system_state SET sediment_thickness=0 WHERE id=(SELECT id FROM system_state ORDER BY id DESC LIMIT 1)`,
        function (err) {
            res.json({ success: true, message: '渠道清淤完成', new_sediment_thickness: 0 });
        }
    );
});

app.post('/api/new_session', (req, res) => {
    systemState.session_id = Date.now();
    systemState.sequence_number = 0;
    res.json({ success: true, session_id: systemState.session_id, message: '新会话已开始' });
});

app.get('/api/state', (req, res) => {
    res.json({
        session_id: systemState.session_id,
        sequence_number: systemState.sequence_number,
        total_irrigation_volume: systemState.total_irrigation_volume,
        total_operation_hours: systemState.total_operation_hours,
        sediment_thickness: engine.sediment.thickness,
        current_wheel_speed: systemState.current_wheel_speed,
        current_channel_width: systemState.current_channel_width,
        sediment_severity: engine.sediment.severity()
    });
});

app.delete('/api/snapshots', (req, res) => {
    db.run('DELETE FROM irrigation_snapshots', function (err) {
        systemState.sequence_number = 0;
        res.json({ success: true });
    });
});

app.listen(PORT, () => {
    console.log(`古代水车灌溉模拟服务器运行在 http://localhost:${PORT}`);
    console.log(`水利引擎就绪 | 会话ID: ${systemState.session_id}`);
});
