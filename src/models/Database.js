const sqlite3 = require('sqlite3').verbose();
const path = require('path');

class Database {
    constructor(dbPath) {
        this.dbPath = dbPath || process.env.DB_PATH || path.join(process.cwd(), 'ancient_waterwheel.db');
        this.db = null;
        this.connected = false;
    }

    connect() {
        return new Promise((resolve, reject) => {
            this.db = new sqlite3.Database(this.dbPath, (err) => {
                if (err) {
                    console.error('数据库连接失败:', err);
                    reject(err);
                } else {
                    this.connected = true;
                    console.log('✅ 古代水利数据库连接成功');
                    resolve(this.db);
                }
            });
        });
    }

    initTables() {
        return new Promise((resolve, reject) => {
            const tables = [
                `CREATE TABLE IF NOT EXISTS waterwheel_profiles (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    wheel_radius REAL DEFAULT 2.0,
                    bucket_count INTEGER DEFAULT 8,
                    bucket_volume REAL DEFAULT 0.05,
                    critical_speed REAL DEFAULT 15,
                    material TEXT DEFAULT 'wood',
                    built_year INTEGER,
                    location TEXT,
                    description TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )`,
                
                `CREATE TABLE IF NOT EXISTS channel_profiles (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    channel_width REAL DEFAULT 1.5,
                    channel_depth REAL DEFAULT 0.8,
                    channel_slope REAL DEFAULT 0.001,
                    length REAL,
                    material TEXT DEFAULT 'earth',
                    max_flow_capacity REAL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )`,
                
                `CREATE TABLE IF NOT EXISTS hydraulic_params (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    wheel_profile_id INTEGER,
                    channel_profile_id INTEGER,
                    gravity REAL DEFAULT 9.81,
                    water_density REAL DEFAULT 1000,
                    sediment_concentration REAL DEFAULT 0.5,
                    base_roughness REAL DEFAULT 0.03,
                    is_active INTEGER DEFAULT 1,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (wheel_profile_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (channel_profile_id) REFERENCES channel_profiles(id)
                )`,
                
                `CREATE TABLE IF NOT EXISTS irrigation_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER,
                    sequence_number INTEGER,
                    wheel_profile_id INTEGER,
                    channel_profile_id INTEGER,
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
                    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (wheel_profile_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (channel_profile_id) REFERENCES channel_profiles(id)
                )`,
                
                `CREATE TABLE IF NOT EXISTS flow_curves (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER,
                    wheel_profile_id INTEGER,
                    channel_profile_id INTEGER,
                    channel_width REAL,
                    sediment_thickness REAL,
                    curve_data TEXT,
                    optimal_speed REAL,
                    max_flow REAL,
                    computed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (wheel_profile_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (channel_profile_id) REFERENCES channel_profiles(id)
                )`,
                
                `CREATE TABLE IF NOT EXISTS maintenance_records (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    waterwheel_id INTEGER,
                    channel_id INTEGER,
                    maintenance_type TEXT,
                    description TEXT,
                    performed_by TEXT,
                    sediment_before REAL,
                    sediment_after REAL,
                    cost REAL,
                    performed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (waterwheel_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (channel_id) REFERENCES channel_profiles(id)
                )`,
                
                `CREATE TABLE IF NOT EXISTS system_state (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    total_irrigation_volume REAL DEFAULT 0,
                    total_operation_hours REAL DEFAULT 0,
                    sediment_thickness REAL DEFAULT 0,
                    current_wheel_profile_id INTEGER,
                    current_channel_profile_id INTEGER,
                    last_calculation_time DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (current_wheel_profile_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (current_channel_profile_id) REFERENCES channel_profiles(id)
                )`,
                
                `CREATE TABLE IF NOT EXISTS historical_irrigation (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    record_date DATE,
                    wheel_profile_id INTEGER,
                    channel_profile_id INTEGER,
                    avg_wheel_speed REAL,
                    total_flow REAL,
                    avg_efficiency REAL,
                    operation_hours REAL,
                    crop_type TEXT,
                    irrigation_area REAL,
                    notes TEXT,
                    FOREIGN KEY (wheel_profile_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (channel_profile_id) REFERENCES channel_profiles(id)
                )`,
                
                `CREATE TABLE IF NOT EXISTS sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER UNIQUE,
                    wheel_profile_id INTEGER,
                    channel_profile_id INTEGER,
                    start_time DATETIME,
                    end_time DATETIME,
                    total_volume REAL DEFAULT 0,
                    avg_efficiency REAL,
                    status TEXT DEFAULT 'active',
                    FOREIGN KEY (wheel_profile_id) REFERENCES waterwheel_profiles(id),
                    FOREIGN KEY (channel_profile_id) REFERENCES channel_profiles(id)
                )`
            ];

            this.db.serialize(() => {
                let completed = 0;
                tables.forEach(sql => {
                    this.db.run(sql, (err) => {
                        if (err) {
                            console.error('建表失败:', err);
                            reject(err);
                            return;
                        }
                        completed++;
                        if (completed === tables.length) {
                            console.log('✅ 数据库表初始化完成');
                            this._initSeedData().then(resolve).catch(reject);
                        }
                    });
                });
            });
        });
    }

    _initSeedData() {
        return new Promise((resolve, reject) => {
            this.db.get('SELECT COUNT(*) as count FROM waterwheel_profiles', (err, row) => {
                if (err) return reject(err);
                if (row.count === 0) {
                    const waterwheels = [
                        { name: '经典古式水车', wheel_radius: 2.0, bucket_count: 8, bucket_volume: 0.05, critical_speed: 15, material: '柏木', built_year: 1850, location: '江南水乡', description: '传统立式水车，适用于中小型灌溉' },
                        { name: '大型灌溉水车', wheel_radius: 3.5, bucket_count: 12, bucket_volume: 0.12, critical_speed: 10, material: '楠木', built_year: 1780, location: '黄河流域', description: '大型水车，适用于大面积农田灌溉' },
                        { name: '小型庭院水车', wheel_radius: 1.2, bucket_count: 6, bucket_volume: 0.02, critical_speed: 20, material: '松木', built_year: 1900, location: '南方园林', description: '小型装饰兼实用水车' }
                    ];
                    
                    const channels = [
                        { name: '标准灌溉渠', channel_width: 1.5, channel_depth: 0.8, channel_slope: 0.001, length: 500, material: '土渠', max_flow_capacity: 0.5 },
                        { name: '宽体主渠', channel_width: 3.0, channel_depth: 1.2, channel_slope: 0.0005, length: 2000, material: '石砌', max_flow_capacity: 2.0 },
                        { name: '窄体支渠', channel_width: 0.8, channel_depth: 0.5, channel_slope: 0.002, length: 150, material: '土渠', max_flow_capacity: 0.15 }
                    ];

                    this.db.serialize(() => {
                        waterwheels.forEach(ww => {
                            this.db.run(`INSERT INTO waterwheel_profiles (name, wheel_radius, bucket_count, bucket_volume, critical_speed, material, built_year, location, description)
                                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                                [ww.name, ww.wheel_radius, ww.bucket_count, ww.bucket_volume, ww.critical_speed, ww.material, ww.built_year, ww.location, ww.description]);
                        });
                        
                        channels.forEach(ch => {
                            this.db.run(`INSERT INTO channel_profiles (name, channel_width, channel_depth, channel_slope, length, material, max_flow_capacity)
                                VALUES (?, ?, ?, ?, ?, ?, ?)`,
                                [ch.name, ch.channel_width, ch.channel_depth, ch.channel_slope, ch.length, ch.material, ch.max_flow_capacity]);
                        });
                        
                        this.db.run(`INSERT INTO hydraulic_params (wheel_profile_id, channel_profile_id, is_active) VALUES (1, 1, 1)`);
                        
                        this.db.run(`INSERT INTO system_state (current_wheel_profile_id, current_channel_profile_id) VALUES (1, 1)`);
                        
                        const historicalData = [];
                        for (let i = 30; i >= 1; i--) {
                            const d = new Date();
                            d.setDate(d.getDate() - i);
                            historicalData.push({
                                date: d.toISOString().split('T')[0],
                                speed: 8 + Math.random() * 10,
                                flow: 0.08 + Math.random() * 0.06,
                                eff: 70 + Math.random() * 20,
                                hours: 4 + Math.random() * 8,
                                area: 10 + Math.random() * 20,
                                crop: ['水稻', '小麦', '蔬菜', '棉花'][Math.floor(Math.random() * 4)]
                            });
                        }
                        
                        historicalData.forEach(h => {
                            this.db.run(`INSERT INTO historical_irrigation 
                                (record_date, wheel_profile_id, channel_profile_id, avg_wheel_speed, total_flow, avg_efficiency, operation_hours, crop_type, irrigation_area)
                                VALUES (?, 1, 1, ?, ?, ?, ?, ?, ?)`,
                                [h.date, h.speed, h.flow, h.eff, h.hours, h.crop, h.area]);
                        });

                        console.log('✅ 种子数据初始化完成');
                        resolve();
                    });
                } else {
                    resolve();
                }
            });
        });
    }

    run(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.run(sql, params, function(err) {
                if (err) reject(err);
                else resolve({ lastID: this.lastID, changes: this.changes });
            });
        });
    }

    get(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.get(sql, params, (err, row) => {
                if (err) reject(err);
                else resolve(row);
            });
        });
    }

    all(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.all(sql, params, (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });
    }

    close() {
        return new Promise((resolve, reject) => {
            this.db.close((err) => {
                if (err) reject(err);
                else {
                    this.connected = false;
                    resolve();
                }
            });
        });
    }
}

module.exports = Database;
