const express = require('express');
const router = express.Router();
const FlowAnalysis = require('../analysis/FlowAnalysis');

module.exports = (db, engine, systemState) => {
    const analysis = new FlowAnalysis(db);

    router.get('/predict', async (req, res) => {
        try {
            const wheelSpeed = parseFloat(req.query.wheel_speed) || 10;
            const channelWidth = parseFloat(req.query.channel_width) || 1.5;
            const hours = parseFloat(req.query.hours) || 1;
            const wheelProfileId = parseInt(req.query.wheel_id) || systemState.wheel_profile_id;
            const channelProfileId = parseInt(req.query.channel_id) || systemState.channel_profile_id;

            await analysis.initEngine(wheelProfileId, channelProfileId);
            const result = analysis.predictFlow(wheelSpeed, channelWidth, hours);
            
            res.json({
                success: true,
                prediction: result,
                parameters: { wheelSpeed, channelWidth, hours }
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/benefit', async (req, res) => {
        try {
            const sessionId = req.query.session_id ? parseInt(req.query.session_id) : null;
            const result = await analysis.calculateBenefit(sessionId);
            
            if (result.error) {
                return res.json({ success: false, ...result });
            }
            
            res.json({
                success: true,
                benefit: result
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/compare', async (req, res) => {
        try {
            const wheelIds = req.query.wheel_ids 
                ? req.query.wheel_ids.split(',').map(Number)
                : [1, 2, 3];
            const channelWidth = parseFloat(req.query.channel_width) || 1.5;
            
            const result = await analysis.compareWaterwheels(wheelIds, channelWidth);
            
            res.json({
                success: true,
                comparison: result
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/historical', async (req, res) => {
        try {
            const days = parseInt(req.query.days) || 30;
            const result = await analysis.historicalAnalysis(days);
            
            if (result.error) {
                return res.json({ success: false, ...result });
            }
            
            res.json({
                success: true,
                analysis: result
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/maintenance', async (req, res) => {
        try {
            const sedimentThickness = parseFloat(req.query.sediment) || engine.sediment.thickness;
            const channelWidth = parseFloat(req.query.channel_width) || systemState.current_channel_width;
            const avgFlow = parseFloat(req.query.avg_flow) || (systemState.total_irrigation_volume / Math.max(systemState.total_operation_hours * 3600, 1));
            
            const result = await analysis.predictMaintenance(sedimentThickness, channelWidth, avgFlow);
            
            res.json({
                success: true,
                maintenance: result
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/efficiency_curve', async (req, res) => {
        try {
            const channelWidth = parseFloat(req.query.channel_width) || 1.5;
            const sedimentThickness = parseFloat(req.query.sediment) || 0;
            const steps = parseInt(req.query.steps) || 31;
            
            const curve = engine.flowCurve.computeCurve(channelWidth, sedimentThickness, 0, 30, steps);
            
            const efficiencyData = curve.points.map(p => ({
                speed: p.speed,
                flow_rate: p.flow_rate,
                efficiency: p.efficiency,
                power_output: p.power_output,
                filling_efficiency: p.filling_efficiency
            }));

            const peakEfficiency = [...efficiencyData].sort((a, b) => b.efficiency - a.efficiency)[0];
            const peakFlow = [...efficiencyData].sort((a, b) => b.flow_rate - a.flow_rate)[0];

            res.json({
                success: true,
                curve: efficiencyData,
                optimal_speed: curve.optimal_speed,
                max_flow: curve.max_flow,
                peak_efficiency: peakEfficiency?.efficiency || 0,
                peak_efficiency_speed: peakEfficiency?.speed || 0,
                analysis: {
                    low_speed_efficiency: efficiencyData.find(d => d.speed === 5)?.efficiency || 0,
                    high_speed_efficiency: efficiencyData.find(d => d.speed === 25)?.efficiency || 0,
                    efficiency_drop_rate: ((peakEfficiency?.efficiency || 0) - (efficiencyData.find(d => d.speed === 30)?.efficiency || 0)) / 30
                }
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/sediment_impact', async (req, res) => {
        try {
            const channelWidth = parseFloat(req.query.channel_width) || 1.5;
            const wheelSpeed = parseFloat(req.query.wheel_speed) || 10;
            const sedimentSteps = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5];
            
            const results = sedimentSteps.map(sediment => {
                const r = engine.calculate(wheelSpeed, channelWidth, sediment, 0);
                return {
                    sediment_thickness: sediment,
                    flow_rate: r.flow_rate,
                    efficiency: r.efficiency,
                    effective_depth: r.effective_depth,
                    manning_n: r.manning_n,
                    flow_reduction: sediment > 0 ? (1 - r.flow_rate / engine.calculate(wheelSpeed, channelWidth, 0, 0).flow_rate) * 100 : 0
                };
            });

            const criticalSediment = results.find(r => r.flow_reduction > 50)?.sediment_thickness || '>0.5m';
            
            res.json({
                success: true,
                impact_curve: results,
                analysis: {
                    channel_width: channelWidth,
                    wheel_speed: wheelSpeed,
                    critical_sediment: criticalSediment,
                    flow_at_clean: results[0].flow_rate,
                    flow_at_severe: results[results.length - 1].flow_rate,
                    total_reduction_percent: ((results[0].flow_rate - results[results.length - 1].flow_rate) / results[0].flow_rate * 100).toFixed(1)
                }
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/report', async (req, res) => {
        try {
            const [benefit, maintenance, historical, state] = await Promise.all([
                analysis.calculateBenefit(systemState.session_id),
                analysis.predictMaintenance(engine.sediment.thickness, systemState.current_channel_width, 
                    systemState.total_irrigation_volume / Math.max(systemState.total_operation_hours * 3600, 0.001)),
                analysis.historicalAnalysis(30),
                db.get('SELECT * FROM system_state ORDER BY id DESC LIMIT 1')
            ]);

            const wheel = await db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [systemState.wheel_profile_id]);
            const channel = await db.get('SELECT * FROM channel_profiles WHERE id = ?', [systemState.channel_profile_id]);

            const report = {
                generated_at: new Date().toISOString(),
                session_id: systemState.session_id,
                equipment: {
                    waterwheel: wheel?.name || '未知',
                    channel: channel?.name || '未知',
                    wheel_radius: wheel?.wheel_radius,
                    bucket_count: wheel?.bucket_count
                },
                current_status: {
                    wheel_speed: systemState.current_wheel_speed,
                    channel_width: systemState.current_channel_width,
                    sediment_thickness: engine.sediment.thickness,
                    sediment_severity: engine.sediment.severity(),
                    total_volume: systemState.total_irrigation_volume,
                    total_hours: systemState.total_operation_hours
                },
                benefit_analysis: benefit.error ? null : benefit,
                maintenance_analysis: maintenance,
                historical_trend: historical.error ? null : historical.trend,
                recommendations: [
                    ...maintenance.recommendations,
                    benefit.error ? '暂无效益数据，建议保存快照进行分析' 
                        : `当前净效益: ¥${benefit.net_benefit.toFixed(2)}，建议优化运行参数`,
                    `系统建议最优转速: ${engine.flowCurve.computeCurve(systemState.current_channel_width, 0, 0, 30, 31).optimal_speed} RPM`
                ]
            };

            res.json({
                success: true,
                report
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    return router;
};
