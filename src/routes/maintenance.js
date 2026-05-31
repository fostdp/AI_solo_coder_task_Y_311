const express = require('express');
const router = express.Router();

function sixtyDaysAgo() {
    const d = new Date();
    d.setDate(d.getDate() - 60);
    return d;
}

module.exports = (db, systemState) => {
    router.get('/records', async (req, res) => {
        try {
            const limit = parseInt(req.query.limit) || 50;
            const rows = await db.all(
                `SELECT mr.*, wp.name as waterwheel_name, cp.name as channel_name
                 FROM maintenance_records mr
                 LEFT JOIN waterwheel_profiles wp ON mr.waterwheel_id = wp.id
                 LEFT JOIN channel_profiles cp ON mr.channel_id = cp.id
                 ORDER BY mr.performed_at DESC LIMIT ?`,
                [limit]
            );
            res.json({ success: true, records: rows });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/records', async (req, res) => {
        try {
            const { 
                waterwheel_id, channel_id, maintenance_type, description, 
                performed_by, sediment_before, sediment_after, cost 
            } = req.body;

            const result = await db.run(
                `INSERT INTO maintenance_records 
                    (waterwheel_id, channel_id, maintenance_type, description, 
                     performed_by, sediment_before, sediment_after, cost)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    waterwheel_id || systemState.wheel_profile_id,
                    channel_id || systemState.channel_profile_id,
                    maintenance_type, description, performed_by || '系统',
                    sediment_before || 0, sediment_after || 0, cost || 0
                ]
            );

            res.json({ success: true, id: result.lastID });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/schedule', async (req, res) => {
        try {
            const now = new Date();
            const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
            const ninetyDaysAgo = new Date(now - 90 * 24 * 60 * 60 * 1000);

            const [lastCleaning, lastMaintenance, sedimentState] = await Promise.all([
                db.get(
                    `SELECT * FROM maintenance_records 
                     WHERE maintenance_type IN ('routine_cleaning', 'deep_cleaning') 
                     ORDER BY performed_at DESC LIMIT 1`
                ),
                db.get(
                    `SELECT * FROM maintenance_records 
                     WHERE maintenance_type = 'wheel_maintenance' 
                     ORDER BY performed_at DESC LIMIT 1`
                ),
                db.get('SELECT * FROM system_state ORDER BY id DESC LIMIT 1')
            ]);

            const schedule = [];
            
            if (!lastCleaning || new Date(lastCleaning.performed_at) < ninetyDaysAgo) {
                schedule.push({
                    type: 'routine_cleaning',
                    name: '常规清淤',
                    priority: 'high',
                    due_date: new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                    estimated_cost: 500,
                    reason: sedimentState?.sediment_thickness > 0.1 
                        ? '渠道淤积已达到需要清理的程度' 
                        : '距离上次清淤已超过90天'
                });
            }

            if (!lastMaintenance || new Date(lastMaintenance.performed_at) < sixtyDaysAgo()) {
                schedule.push({
                    type: 'wheel_maintenance',
                    name: '水车维护',
                    priority: 'medium',
                    due_date: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                    estimated_cost: 300,
                    reason: '定期检查水车部件，润滑轴承'
                });
            }

            if (sedimentState?.sediment_thickness > 0.25) {
                schedule.push({
                    type: 'deep_cleaning',
                    name: '深度清淤',
                    priority: 'urgent',
                    due_date: new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                    estimated_cost: 1500,
                    reason: '淤积严重，已显著影响输水效率'
                });
            }

            const history = await db.all(
                `SELECT mr.*, wp.name as waterwheel_name, cp.name as channel_name
                 FROM maintenance_records mr
                 LEFT JOIN waterwheel_profiles wp ON mr.waterwheel_id = wp.id
                 LEFT JOIN channel_profiles cp ON mr.channel_id = cp.id
                 WHERE mr.performed_at >= ?
                 ORDER BY mr.performed_at DESC`,
                [ninetyDaysAgo.toISOString()]
            );

            const stats = {
                total_records: history.length,
                total_cost: history.reduce((s, r) => s + (r.cost || 0), 0),
                sediment_removed: history.reduce((s, r) => s + Math.max(0, (r.sediment_before || 0) - (r.sediment_after || 0)), 0),
                cleanings_count: history.filter(r => r.maintenance_type.includes('cleaning')).length,
                maintenance_count: history.filter(r => r.maintenance_type === 'wheel_maintenance').length
            };

            res.json({
                success: true,
                upcoming: schedule.sort((a, b) => {
                    const priorityOrder = { urgent: 0, high: 1, medium: 2, low: 3 };
                    return priorityOrder[a.priority] - priorityOrder[b.priority];
                }),
                history,
                statistics: stats
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/cost_analysis', async (req, res) => {
        try {
            const days = parseInt(req.query.days) || 365;
            const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

            const records = await db.all(
                `SELECT * FROM maintenance_records WHERE performed_at >= ? ORDER BY performed_at`,
                [sinceDate.toISOString()]
            );

            const byType = {};
            records.forEach(r => {
                if (!byType[r.maintenance_type]) {
                    byType[r.maintenance_type] = { count: 0, total_cost: 0, total_sediment_removed: 0 };
                }
                byType[r.maintenance_type].count++;
                byType[r.maintenance_type].total_cost += r.cost || 0;
                byType[r.maintenance_type].total_sediment_removed += Math.max(0, (r.sediment_before || 0) - (r.sediment_after || 0));
            });

            const monthlyCost = {};
            records.forEach(r => {
                const month = r.performed_at.substring(0, 7);
                if (!monthlyCost[month]) monthlyCost[month] = 0;
                monthlyCost[month] += r.cost || 0;
            });

            const costTrend = Object.entries(monthlyCost).map(([month, cost]) => ({
                month,
                cost,
                maintenance_count: records.filter(r => r.performed_at.startsWith(month)).length
            }));

            res.json({
                success: true,
                period_days: days,
                by_type: byType,
                monthly_trend: costTrend,
                summary: {
                    total_maintenance: records.length,
                    total_cost: records.reduce((s, r) => s + (r.cost || 0), 0),
                    avg_cost_per_maintenance: records.length > 0 
                        ? records.reduce((s, r) => s + (r.cost || 0), 0) / records.length 
                        : 0,
                    total_sediment_removed: records.reduce((s, r) => s + Math.max(0, (r.sediment_before || 0) - (r.sediment_after || 0)), 0),
                    estimated_annual_cost: records.length > 0
                        ? (records.reduce((s, r) => s + (r.cost || 0), 0) / days) * 365
                        : 0
                }
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    return router;
};
