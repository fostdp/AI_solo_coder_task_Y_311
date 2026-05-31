const formatNumber = (num, decimals = 2) => {
    if (typeof num !== 'number' || isNaN(num)) return '0.00';
    return num.toFixed(decimals);
};

const formatVolume = (cubicMeters) => {
    if (cubicMeters >= 1000) {
        return `${formatNumber(cubicMeters / 1000, 2)} km³`;
    }
    return `${formatNumber(cubicMeters, 2)} m³`;
};

const formatFlowRate = (cubicMetersPerSecond) => {
    if (cubicMetersPerSecond >= 1) {
        return `${formatNumber(cubicMetersPerSecond, 2)} m³/s`;
    }
    if (cubicMetersPerSecond >= 0.001) {
        return `${formatNumber(cubicMetersPerSecond * 1000, 2)} L/s`;
    }
    return `${formatNumber(cubicMetersPerSecond, 4)} m³/s`;
};

const formatTime = (hours) => {
    if (hours < 1) {
        return `${Math.round(hours * 60)} 分钟`;
    }
    if (hours < 24) {
        return `${formatNumber(hours, 1)} 小时`;
    }
    const days = hours / 24;
    return `${formatNumber(days, 1)} 天`;
};

const formatDate = (date) => {
    const d = new Date(date);
    return d.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    });
};

const calculatePercentage = (value, total) => {
    if (total === 0) return 0;
    return (value / total) * 100;
};

const calculateAverage = (arr, key = null) => {
    if (arr.length === 0) return 0;
    const sum = key 
        ? arr.reduce((s, item) => s + (item[key] || 0), 0)
        : arr.reduce((s, v) => s + (v || 0), 0);
    return sum / arr.length;
};

const calculateTrend = (values) => {
    if (values.length < 2) return { slope: 0, direction: 'stable' };
    
    const n = values.length;
    const xSum = n * (n - 1) / 2;
    const ySum = values.reduce((s, v) => s + v, 0);
    const xySum = values.reduce((s, v, i) => s + i * v, 0);
    const x2Sum = n * (n - 1) * (2 * n - 1) / 6;
    
    const slope = (n * xySum - xSum * ySum) / (n * x2Sum - xSum * xSum);
    
    return {
        slope,
        direction: slope > 0.01 ? 'increasing' : slope < -0.01 ? 'decreasing' : 'stable',
        average: ySum / n
    };
};

const roundTo = (num, decimals = 2) => {
    const factor = Math.pow(10, decimals);
    return Math.round(num * factor) / factor;
};

const clamp = (value, min, max) => {
    return Math.min(Math.max(value, min), max);
};

const generateId = (prefix = '') => {
    return `${prefix}${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
};

const deepClone = (obj) => {
    return JSON.parse(JSON.stringify(obj));
};

const throttle = (func, wait) => {
    let timeout = null;
    return (...args) => {
        if (!timeout) {
            timeout = setTimeout(() => {
                func(...args);
                timeout = null;
            }, wait);
        }
    };
};

const debounce = (func, wait) => {
    let timeout = null;
    return (...args) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => func(...args), wait);
    };
};

const getWaterwheelType = (wheelRadius, bucketCount, criticalSpeed) => {
    if (wheelRadius >= 3.0) return '大型灌溉水车';
    if (wheelRadius <= 1.5) return '小型庭院水车';
    if (criticalSpeed >= 18) return '高速型水车';
    if (bucketCount >= 10) return '多斗式水车';
    return '标准型水车';
};

const getChannelType = (width, depth, slope, material) => {
    if (width >= 2.5) return '主渠';
    if (width <= 1.0) return '支渠';
    if (material === 'stone' || material === '石砌') return '石砌渠';
    if (material === 'concrete') return '混凝土渠';
    return '土渠';
};

const getSeverityLabel = (severity) => {
    const labels = {
        clean: '清洁',
        light: '轻微淤积',
        moderate: '中度淤积',
        severe: '严重淤积'
    };
    return labels[severity] || severity;
};

const getSpeedStatusLabel = (status) => {
    const labels = {
        stopped: '停止',
        normal: '正常',
        high: '偏高',
        over: '过高'
    };
    return labels[status] || status;
};

const getTrendLabel = (direction) => {
    const labels = {
        increasing: '上升',
        decreasing: '下降',
        stable: '稳定'
    };
    return labels[direction] || direction;
};

const getTrendIcon = (direction) => {
    const icons = {
        increasing: '📈',
        decreasing: '📉',
        stable: '➡️'
    };
    return icons[direction] || '➡️';
};

const calculateIrrigationArea = (totalVolume, cropType = 'default') => {
    const factors = {
        '水稻': 150,
        '小麦': 100,
        '蔬菜': 80,
        '棉花': 120,
        'default': 100
    };
    const factor = factors[cropType] || factors.default;
    return totalVolume / factor;
};

const calculateCropYield = (irrigationVolume, area, cropType = 'default') => {
    const baseYield = {
        '水稻': 7500,
        '小麦': 6000,
        '蔬菜': 15000,
        '棉花': 1500,
        'default': 5000
    };
    const base = baseYield[cropType] || baseYield.default;
    const efficiency = Math.min(irrigationVolume / (area * 100), 1.2);
    return area * base * efficiency / 1000;
};

const calculateWaterCost = (volume, pricePerCubicMeter = 0.5) => {
    return volume * pricePerCubicMeter;
};

const calculatePowerCost = (power, hours, pricePerKwh = 0.6) => {
    return power * hours * pricePerKwh;
};

const calculateROI = (benefit, cost) => {
    if (cost === 0) return 0;
    return ((benefit - cost) / cost) * 100;
};

const validateWaterwheelParams = (params) => {
    const errors = [];
    
    if (params.wheel_radius && (params.wheel_radius < 0.5 || params.wheel_radius > 10)) {
        errors.push('水车半径应在0.5-10米之间');
    }
    if (params.bucket_count && (params.bucket_count < 4 || params.bucket_count > 24)) {
        errors.push('水斗数量应在4-24之间');
    }
    if (params.bucket_volume && (params.bucket_volume < 0.01 || params.bucket_volume > 0.5)) {
        errors.push('水斗容积应在0.01-0.5立方米之间');
    }
    if (params.critical_speed && (params.critical_speed < 5 || params.critical_speed > 30)) {
        errors.push('临界转速应在5-30 RPM之间');
    }
    
    return errors;
};

const validateChannelParams = (params) => {
    const errors = [];
    
    if (params.channel_width && (params.channel_width < 0.3 || params.channel_width > 10)) {
        errors.push('渠道宽度应在0.3-10米之间');
    }
    if (params.channel_depth && (params.channel_depth < 0.2 || params.channel_depth > 3)) {
        errors.push('渠道深度应在0.2-3米之间');
    }
    if (params.channel_slope && (params.channel_slope < 0.0001 || params.channel_slope > 0.01)) {
        errors.push('渠道坡度应在0.0001-0.01之间');
    }
    
    return errors;
};

module.exports = {
    formatNumber,
    formatVolume,
    formatFlowRate,
    formatTime,
    formatDate,
    calculatePercentage,
    calculateAverage,
    calculateTrend,
    roundTo,
    clamp,
    generateId,
    deepClone,
    throttle,
    debounce,
    getWaterwheelType,
    getChannelType,
    getSeverityLabel,
    getSpeedStatusLabel,
    getTrendLabel,
    getTrendIcon,
    calculateIrrigationArea,
    calculateCropYield,
    calculateWaterCost,
    calculatePowerCost,
    calculateROI,
    validateWaterwheelParams,
    validateChannelParams
};
