const express = require('express');
const router = express.Router();

module.exports = (db, engine, systemState) => {
    router.get('/waterwheels', async (req, res) => {
        try {
            const rows = await db.all('SELECT * FROM waterwheel_profiles ORDER BY id');
            res.json(rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/waterwheels/:id', async (req, res) => {
        try {
            const row = await db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [req.params.id]);
            if (!row) return res.status(404).json({ error: '水车档案不存在' });
            res.json(row);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/waterwheels', async (req, res) => {
        try {
            const { name, wheel_radius, bucket_count, bucket_volume, critical_speed, material, built_year, location, description } = req.body;
            const result = await db.run(
                `INSERT INTO waterwheel_profiles 
                    (name, wheel_radius, bucket_count, bucket_volume, critical_speed, material, built_year, location, description)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [name, wheel_radius, bucket_count, bucket_volume, critical_speed, material, built_year, location, description]
            );
            res.json({ success: true, id: result.lastID });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.put('/waterwheels/:id', async (req, res) => {
        try {
            const { name, wheel_radius, bucket_count, bucket_volume, critical_speed, material, built_year, location, description } = req.body;
            await db.run(
                `UPDATE waterwheel_profiles SET name=?, wheel_radius=?, bucket_count=?, bucket_volume=?, 
                    critical_speed=?, material=?, built_year=?, location=?, description=?
                 WHERE id=?`,
                [name, wheel_radius, bucket_count, bucket_volume, critical_speed, material, built_year, location, description, req.params.id]
            );
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/channels', async (req, res) => {
        try {
            const rows = await db.all('SELECT * FROM channel_profiles ORDER BY id');
            res.json(rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/channels/:id', async (req, res) => {
        try {
            const row = await db.get('SELECT * FROM channel_profiles WHERE id = ?', [req.params.id]);
            if (!row) return res.status(404).json({ error: '渠道档案不存在' });
            res.json(row);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/channels', async (req, res) => {
        try {
            const { name, channel_width, channel_depth, channel_slope, length, material, max_flow_capacity } = req.body;
            const result = await db.run(
                `INSERT INTO channel_profiles 
                    (name, channel_width, channel_depth, channel_slope, length, material, max_flow_capacity)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [name, channel_width, channel_depth, channel_slope, length, material, max_flow_capacity]
            );
            res.json({ success: true, id: result.lastID });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/select', async (req, res) => {
        try {
            const { wheel_profile_id, channel_profile_id } = req.body;
            
            const wheel = await db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [wheel_profile_id]);
            const channel = await db.get('SELECT * FROM channel_profiles WHERE id = ?', [channel_profile_id]);
            
            if (!wheel || !channel) {
                return res.status(400).json({ error: '无效的水车或渠道ID' });
            }

            const params = await db.get('SELECT * FROM hydraulic_params WHERE is_active = 1 ORDER BY id DESC LIMIT 1');

            const { AncientHydraulicEngine } = require('../../hydraulic-engine');
            const newEngine = new AncientHydraulicEngine({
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

            systemState.wheel_profile_id = wheel_profile_id;
            systemState.channel_profile_id = channel_profile_id;
            
            Object.assign(engine.bucketLift, {
                wheelRadius: wheel.wheel_radius,
                bucketCount: wheel.bucket_count,
                bucketVolume: wheel.bucket_volume,
                criticalSpeed: wheel.critical_speed
            });
            Object.assign(engine.channelFlow, {
                baseDepth: channel.channel_depth,
                slope: channel.channel_slope
            });

            await db.run(
                `UPDATE system_state SET current_wheel_profile_id=?, current_channel_profile_id=?
                 WHERE id=(SELECT id FROM system_state ORDER BY id DESC LIMIT 1)`,
                [wheel_profile_id, channel_profile_id]
            );

            res.json({ 
                success: true, 
                message: '配置已切换',
                wheel: wheel.name,
                channel: channel.name
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/current', async (req, res) => {
        try {
            const wheel = await db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [systemState.wheel_profile_id]);
            const channel = await db.get('SELECT * FROM channel_profiles WHERE id = ?', [systemState.channel_profile_id]);
            const params = await db.get('SELECT * FROM hydraulic_params WHERE is_active = 1 ORDER BY id DESC LIMIT 1');
            
            res.json({
                wheel,
                channel,
                params
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/params', async (req, res) => {
        try {
            const params = await db.get('SELECT * FROM hydraulic_params WHERE is_active = 1 ORDER BY id DESC LIMIT 1');
            res.json(params);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.put('/params', async (req, res) => {
        try {
            const { gravity, water_density, sediment_concentration, base_roughness } = req.body;
            await db.run(
                `UPDATE hydraulic_params SET gravity=?, water_density=?, sediment_concentration=?, base_roughness=?
                 WHERE id=(SELECT id FROM hydraulic_params WHERE is_active = 1 ORDER BY id DESC LIMIT 1)`,
                [gravity, water_density, sediment_concentration, base_roughness]
            );
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    return router;
};
