const { AncientHydraulicEngine } = require('../../hydraulic-engine');

class FlowAnalysis {
    constructor(database) {
        this.db = database;
        this.engine = null;
    }

    async initEngine(wheelProfileId = 1, channelProfileId = 1) {
        const wheel = await this.db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [wheelProfileId]);
        const channel = await this.db.get('SELECT * FROM channel_profiles WHERE id = ?', [channelProfileId]);
        const params = await this.db.get('SELECT * FROM hydraulic_params WHERE is_active = 1 ORDER BY id DESC LIMIT 1');
        
        if (!wheel || !channel) {
            throw new Error('找不到指定的水车或渠道档案');
        }

        this.engine = new AncientHydraulicEngine({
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

        return { wheel, channel, params };
    }

    predictFlow(wheelSpeed, channelWidth, hours = 1) {
        if (!this.engine) {
            throw new Error('引擎未初始化');
        }

        const result = this.engine.calculate(wheelSpeed, channelWidth, 0, 0);
        const totalVolume = result.flow_rate * hours * 3600;
        const power = result.power_output * hours;

        return {
            instant_flow: result.flow_rate,
            predict_volume: totalVolume,
            predict_power: power,
            predict_efficiency: result.efficiency,
            water_lifted_per_hour: result.water_lifted * 3600,
            optimal_speed: result.optimal_speed || this._findOptimalSpeed(channelWidth)
        };
    }

    _findOptimalSpeed(channelWidth) {
        if (!this.engine) return 0;
        const curve = this.engine.flowCurve.computeCurve(channelWidth, 0, 0, 30, 31);
        return curve.optimal_speed;
    }

    async calculateBenefit(sessionId = null) {
        const snapshots = sessionId 
            ? await this.db.all('SELECT * FROM irrigation_snapshots WHERE session_id = ? ORDER BY sequence_number', [sessionId])
            : await this.db.all('SELECT * FROM irrigation_snapshots ORDER BY timestamp');

        if (snapshots.length === 0) {
            return { error: '没有足够的数据进行效益分析' };
        }

        const totalVolume = snapshots[snapshots.length - 1].total_irrigation_volume;
        const totalHours = snapshots[snapshots.length - 1].total_operation_hours;
        const avgEfficiency = snapshots.reduce((s, r) => s + r.efficiency, 0) / snapshots.length;
        const avgFlow = snapshots.reduce((s, r) => s + r.flow_rate, 0) / snapshots.length;
        const maxFlow = Math.max(...snapshots.map(r => r.flow_rate));
        
        const waterPrice = 0.5;
        const electricityPrice = 0.6;
        const avgPower = snapshots.reduce((s, r) => s + r.power_output, 0) / snapshots.length;
        
        const waterValue = totalVolume * waterPrice;
        const powerCost = avgPower * totalHours * electricityPrice;
        const netBenefit = waterValue - powerCost;

        const irrigationArea = totalVolume / 100;
        
        return {
            total_volume: totalVolume,
            total_hours: totalHours,
            data_points: snapshots.length,
            avg_flow: avgFlow,
            max_flow: maxFlow,
            avg_efficiency: avgEfficiency,
            avg_power_output: avgPower,
            water_value: waterValue,
            power_cost: powerCost,
            net_benefit: netBenefit,
            irrigation_area_estimate: irrigationArea,
            unit_efficiency: avgEfficiency > 0 ? netBenefit / avgEfficiency : 0,
            currency: 'CNY',
            water_price: waterPrice,
            electricity_price: electricityPrice
        };
    }

    async compareWaterwheels(wheelIds, channelWidth = 1.5) {
        const results = [];
        
        for (const id of wheelIds) {
            const wheel = await this.db.get('SELECT * FROM waterwheel_profiles WHERE id = ?', [id]);
            if (!wheel) continue;

            await this.initEngine(id, 1);
            const curve = this.engine.flowCurve.computeCurve(channelWidth, 0, 0, 30, 31);
            
            results.push({
                wheel_id: id,
                name: wheel.name,
                wheel_radius: wheel.wheel_radius,
                bucket_count: wheel.bucket_count,
                bucket_volume: wheel.bucket_volume,
                critical_speed: wheel.critical_speed,
                optimal_speed: curve.optimal_speed,
                max_flow: curve.max_flow,
                material: wheel.material,
                built_year: wheel.built_year,
                flow_curve: curve.points
            });
        }

        const best = results.reduce((prev, curr) => 
            curr.max_flow > prev.max_flow ? curr : prev
        );

        return {
            compared: results.length,
            channel_width: channelWidth,
            best_performer: best.name,
            best_flow: best.max_flow,
            results,
            recommendations: this._generateRecommendations(results)
        };
    }

    _generateRecommendations(results) {
        const recs = [];
        
        if (results.length >= 2) {
            const sorted = [...results].sort((a, b) => b.max_flow - a.max_flow);
            const improvement = ((sorted[0].max_flow - sorted[1].max_flow) / sorted[1].max_flow * 100).toFixed(1);
            recs.push(`最佳水车 ${sorted[0].name} 比次优方案流量提升 ${improvement}%`);
            
            if (sorted[0].critical_speed < sorted[1].critical_speed) {
                recs.push('建议优先使用临界转速较低的水车，可降低机械磨损');
            }
        }

        results.forEach(r => {
            if (r.critical_speed < 10) {
                recs.push(`${r.name} 适合低速稳定运行场景`);
            } else if (r.critical_speed > 18) {
                recs.push(`${r.name} 适合高速大流量场景`);
            }
        });

        return recs;
    }

    async historicalAnalysis(days = 30) {
        const data = await this.db.all(
            `SELECT * FROM historical_irrigation 
             WHERE record_date >= date('now', '-${days} days') 
             ORDER BY record_date`
        );

        if (data.length === 0) {
            return { error: '没有历史数据' };
        }

        const stats = {
            total_volume: data.reduce((s, r) => s + r.total_flow, 0),
            total_hours: data.reduce((s, r) => s + r.operation_hours, 0),
            avg_speed: data.reduce((s, r) => s + r.avg_wheel_speed, 0) / data.length,
            avg_flow: data.reduce((s, r) => s + r.total_flow, 0) / data.length,
            avg_efficiency: data.reduce((s, r) => s + r.avg_efficiency, 0) / data.length,
            total_area: data.reduce((s, r) => s + r.irrigation_area, 0),
            data_points: data.length,
            period_days: days
        };

        const byCrop = {};
        data.forEach(d => {
            if (!byCrop[d.crop_type]) {
                byCrop[d.crop_type] = { count: 0, total_flow: 0, total_area: 0 };
            }
            byCrop[d.crop_type].count++;
            byCrop[d.crop_type].total_flow += d.total_flow;
            byCrop[d.crop_type].total_area += d.irrigation_area;
        });

        const trend = this._calculateTrend(data);

        return {
            summary: stats,
            by_crop: byCrop,
            trend: trend,
            daily_data: data.map(d => ({
                date: d.record_date,
                flow: d.total_flow,
                speed: d.avg_wheel_speed,
                efficiency: d.avg_efficiency,
                crop: d.crop_type,
                area: d.irrigation_area
            }))
        };
    }

    _calculateTrend(data) {
        if (data.length < 2) return { direction: 'stable', slope: 0 };
        
        const n = data.length;
        const xSum = n * (n - 1) / 2;
        const ySum = data.reduce((s, d) => s + d.total_flow, 0);
        const xySum = data.reduce((s, d, i) => s + i * d.total_flow, 0);
        const x2Sum = n * (n - 1) * (2 * n - 1) / 6;
        
        const slope = (n * xySum - xSum * ySum) / (n * x2Sum - xSum * xSum);
        
        return {
            slope: slope,
            direction: slope > 0.01 ? 'increasing' : slope < -0.01 ? 'decreasing' : 'stable',
            avg_daily_flow: ySum / n,
            unit: 'm³/day'
        };
    }

    async predictMaintenance(sedimentThickness, channelWidth, avgFlow) {
        const daysToSevere = sedimentThickness >= 0.35 ? 0 :
            Math.max(0, Math.round((0.35 - sedimentThickness) / (avgFlow * 0.0001 * 86400)));

        const maintenanceTypes = [
            {
                type: 'routine_cleaning',
                name: '常规清淤',
                description: '清除渠道底部泥沙',
                threshold: 0.1,
                frequency_days: 90,
                cost_estimate: 500,
                benefits: { flow_improvement: '10-15%', efficiency_improvement: '5-8%' }
            },
            {
                type: 'deep_cleaning',
                name: '深度清淤',
                description: '全面清淤并修复渠道',
                threshold: 0.25,
                frequency_days: 180,
                cost_estimate: 1500,
                benefits: { flow_improvement: '25-35%', efficiency_improvement: '15-20%' }
            },
            {
                type: 'wheel_maintenance',
                name: '水车维护',
                description: '检查水车部件，润滑轴承',
                threshold: null,
                frequency_days: 60,
                cost_estimate: 300,
                benefits: { reliability: '提高', lifespan: '延长' }
            }
        ];

        const dueMaintenance = maintenanceTypes.filter(m => 
            m.threshold === null || sedimentThickness >= m.threshold
        );

        return {
            current_sediment: sedimentThickness,
            days_to_severe: daysToSevere,
            maintenance_due: dueMaintenance,
            all_schedules: maintenanceTypes,
            recommendations: [
                daysToSevere < 7 ? '⚠️ 紧急：淤积即将达到严重程度，建议立即清淤' :
                daysToSevere < 30 ? '🔔 建议：30天内需要进行清淤作业' :
                '✅ 状态良好，按计划维护即可',
                `当前流量 ${avgFlow.toFixed(3)} m³/s，${sedimentThickness > 0.1 ? '淤积已影响输水效率' : '输水效率正常'}`
            ]
        };
    }
}

module.exports = FlowAnalysis;
