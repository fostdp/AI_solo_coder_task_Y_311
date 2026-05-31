class BucketLiftModel {
    constructor(config) {
        this.wheelRadius = config.wheelRadius || 2.0;
        this.bucketCount = config.bucketCount || 8;
        this.bucketVolume = config.bucketVolume || 0.05;
        this.criticalSpeed = config.criticalSpeed || 15;
        this.gravity = config.gravity || 9.81;
        this.waterDensity = config.waterDensity || 1000;
    }

    fillingEfficiency(wheelSpeed) {
        if (wheelSpeed <= 0) return 0;
        const halfCritical = this.criticalSpeed * 0.5;
        if (wheelSpeed <= halfCritical) {
            return 1.0;
        }
        if (wheelSpeed <= this.criticalSpeed) {
            return 1.0 - ((wheelSpeed - halfCritical) / halfCritical) * 0.3;
        }
        const ratio = Math.min((wheelSpeed - this.criticalSpeed) / this.criticalSpeed, 2);
        return 0.7 * Math.exp(-ratio * 0.8);
    }

    effectiveVolume(wheelSpeed) {
        return this.bucketVolume * this.fillingEfficiency(wheelSpeed);
    }

    liftedFlow(wheelSpeed) {
        const vol = this.effectiveVolume(wheelSpeed);
        return this.bucketCount * vol * wheelSpeed / 60;
    }

    angularVelocity(wheelSpeed) {
        return wheelSpeed * 2 * Math.PI / 60;
    }

    potentialPower(wheelSpeed) {
        const flow = this.liftedFlow(wheelSpeed);
        return this.waterDensity * this.gravity * flow * this.wheelRadius;
    }

    speedStatus(wheelSpeed) {
        if (wheelSpeed <= 0) return 'stopped';
        if (wheelSpeed <= this.criticalSpeed * 0.5) return 'normal';
        if (wheelSpeed <= this.criticalSpeed) return 'high';
        return 'over';
    }
}

class ChannelFlowModel {
    constructor(config) {
        this.baseDepth = config.channelDepth || 0.8;
        this.slope = config.channelSlope || 0.001;
        this.baseRoughness = 0.03;
    }

    roughness(sedimentThickness) {
        return this.baseRoughness + sedimentThickness * 0.1;
    }

    effectiveDepth(sedimentThickness) {
        return Math.max(this.baseDepth - sedimentThickness, 0.1);
    }

    hydraulicRadius(width, depth) {
        return (width * depth) / (width + 2 * depth);
    }

    manningFlow(width, sedimentThickness) {
        const n = this.roughness(sedimentThickness);
        const d = this.effectiveDepth(sedimentThickness);
        const R = this.hydraulicRadius(width, d);
        return (1 / n) * width * d * Math.pow(R, 2 / 3) * Math.sqrt(this.slope);
    }

    conveyance(width, sedimentThickness) {
        const n = this.roughness(sedimentThickness);
        const d = this.effectiveDepth(sedimentThickness);
        const R = this.hydraulicRadius(width, d);
        return {
            n,
            effectiveDepth: d,
            hydraulicRadius: R,
            flowCapacity: this.manningFlow(width, sedimentThickness)
        };
    }
}

class SedimentModel {
    constructor(config) {
        this.concentration = config.sedimentConcentration || 0.5;
        this.maxThickness = 0.5;
        this.depositionK = 0.0001;
        this.thickness = 0;
    }

    deposit(flowRate, dtSeconds) {
        const rate = this.concentration * flowRate * this.depositionK;
        this.thickness = Math.min(this.thickness + rate * dtSeconds, this.maxThickness);
        return this.thickness;
    }

    transportFactor(flowRate) {
        if (flowRate <= 0) return 0;
        return Math.min(flowRate * 10, 1.0);
    }

    clear() {
        this.thickness = 0;
        return 0;
    }

    loadState(thickness) {
        this.thickness = thickness || 0;
    }

    severity() {
        if (this.thickness < 0.05) return 'clean';
        if (this.thickness < 0.2) return 'light';
        if (this.thickness < 0.35) return 'moderate';
        return 'severe';
    }
}

class FlowCurveStore {
    constructor(engine) {
        this.engine = engine;
    }

    computeCurve(channelWidth, sedimentThickness, speedMin, speedMax, steps) {
        speedMin = speedMin || 0;
        speedMax = speedMax || 30;
        steps = steps || 31;
        const delta = (speedMax - speedMin) / (steps - 1);
        const points = [];
        let optimalSpeed = 0;
        let maxFlow = 0;

        for (let i = 0; i < steps; i++) {
            const speed = speedMin + delta * i;
            const r = this.engine.calculate(speed, channelWidth, sedimentThickness, 0);
            points.push({
                speed: Math.round(speed * 10) / 10,
                flow_rate: r.flow_rate,
                water_lifted: r.water_lifted,
                channel_flow: r.channel_flow,
                filling_efficiency: r.filling_efficiency,
                efficiency: r.efficiency,
                power_output: r.power_output
            });
            if (r.flow_rate > maxFlow) {
                maxFlow = r.flow_rate;
                optimalSpeed = speed;
            }
        }

        return {
            channel_width: channelWidth,
            sediment_thickness: sedimentThickness,
            points,
            optimal_speed: Math.round(optimalSpeed * 10) / 10,
            max_flow: maxFlow,
            computed_at: new Date().toISOString()
        };
    }
}

class AncientHydraulicEngine {
    constructor(config) {
        config = config || {};
        this.bucketLift = new BucketLiftModel(config);
        this.channelFlow = new ChannelFlowModel(config);
        this.sediment = new SedimentModel(config);
        this.flowCurve = new FlowCurveStore(this);
    }

    calculate(wheelSpeed, channelWidth, sedimentThickness, dtSeconds) {
        const liftResult = this._calcLift(wheelSpeed);
        const channelResult = this._calcChannel(channelWidth, sedimentThickness || this.sediment.thickness);
        const combined = this._combine(wheelSpeed, liftResult, channelResult);

        if (dtSeconds > 0 && dtSeconds < 3600 && combined.flow_rate > 0) {
            this.sediment.deposit(combined.flow_rate, dtSeconds);
        }

        return {
            flow_rate: combined.flow_rate,
            water_lifted: liftResult.waterLifted,
            channel_flow: channelResult.manningFlow,
            filling_efficiency: liftResult.fillingEfficiency,
            efficiency: combined.efficiency,
            power_output: combined.powerOutput,
            sediment_thickness: sedimentThickness !== undefined ? sedimentThickness : this.sediment.thickness,
            effective_depth: channelResult.effectiveDepth,
            manning_n: channelResult.n,
            critical_speed: this.bucketLift.criticalSpeed,
            speed_status: this.bucketLift.speedStatus(wheelSpeed),
            sediment_severity: this.sediment.severity(),
            optimal_speed: null
        };
    }

    _calcLift(wheelSpeed) {
        const fillingEfficiency = this.bucketLift.fillingEfficiency(wheelSpeed);
        const effectiveVolume = this.bucketLift.effectiveVolume(wheelSpeed);
        const waterLifted = this.bucketLift.liftedFlow(wheelSpeed);
        const angularVelocity = this.bucketLift.angularVelocity(wheelSpeed);
        const potentialPower = this.bucketLift.potentialPower(wheelSpeed);
        return { fillingEfficiency, effectiveVolume, waterLifted, angularVelocity, potentialPower };
    }

    _calcChannel(width, sedimentThickness) {
        const n = this.channelFlow.roughness(sedimentThickness);
        const effectiveDepth = this.channelFlow.effectiveDepth(sedimentThickness);
        const R = this.channelFlow.hydraulicRadius(width, effectiveDepth);
        const manningFlow = this.channelFlow.manningFlow(width, sedimentThickness);
        return { n, effectiveDepth, hydraulicRadius: R, manningFlow };
    }

    _combine(wheelSpeed, lift, channel) {
        const totalFlow = Math.min(lift.waterLifted + channel.manningFlow * 0.1, channel.manningFlow);
        const inputPower = 0.5 * this.bucketLift.waterDensity * channel.manningFlow
            * Math.pow(lift.angularVelocity * this.bucketLift.wheelRadius, 2) / 10;
        const efficiency = inputPower > 0
            ? Math.min((lift.potentialPower / inputPower) * 100, 95)
            : 0;
        const powerOutput = lift.potentialPower / 1000;
        return { flow_rate: totalFlow, efficiency, powerOutput };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AncientHydraulicEngine, BucketLiftModel, ChannelFlowModel, SedimentModel, FlowCurveStore };
}
