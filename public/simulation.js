const API_BASE_URL = '/api/simulation';

const canvas = document.getElementById('simulationCanvas');
const ctx = canvas.getContext('2d');
const curveCanvas = document.getElementById('curveCanvas');
const curveCtx = curveCanvas.getContext('2d');
const characteristicCanvas = document.getElementById('characteristicCanvas');
const charCtx = characteristicCanvas.getContext('2d');

let wheelAngle = 0;
let wheelSpeed = 10;
let channelWidth = 1.5;
let waterParticles = [];
let liftedWaterDrops = [];
let irrigationParticles = [];
let sedimentParticles = [];
let flowHistory = [];
const maxFlowHistory = 50;
let characteristicCurve = null;

let lastTime = 0;
let fps = 60;
let frameCount = 0;
let lastFpsUpdate = 0;

const particlePool = {
    water: [],
    lifted: [],
    irrigation: [],
    sediment: [],
    maxSize: 200,

    getWater(x, y, speed) {
        if (this.water.length > 0) {
            const p = this.water.pop();
            p.x = x; p.y = y; p.baseSpeed = speed; p.speed = speed;
            p.alpha = 0.6 + Math.random() * 0.4;
            p.wobble = Math.random() * Math.PI * 2;
            return p;
        }
        return new WaterParticle(x, y, speed);
    },

    releaseWater(p) {
        if (this.water.length < this.maxSize) this.water.push(p);
    },

    getLifted(x, y, targetY, scale) {
        if (this.lifted.length > 0) {
            const p = this.lifted.pop();
            p.x = x; p.y = y; p.targetY = targetY; p.startY = y;
            p.progress = 0; p.active = true; p.alpha = 0.8;
            p.size = (2 + Math.random() * 2) * scale;
            return p;
        }
        return new LiftedDrop(x, y, targetY, scale);
    },

    releaseLifted(p) {
        if (this.lifted.length < this.maxSize) this.lifted.push(p);
    },

    getIrrigation(x, y, scale) {
        if (this.irrigation.length > 0) {
            const p = this.irrigation.pop();
            p.x = x; p.y = y; p.vx = -1 - Math.random() * 2; p.vy = 0.5 + Math.random() * 1;
            p.size = (2 + Math.random() * 3) * scale; p.alpha = 0.9; p.life = 1;
            return p;
        }
        return new IrrigationParticle(x, y, scale);
    },

    releaseIrrigation(p) {
        if (this.irrigation.length < this.maxSize) this.irrigation.push(p);
    },

    getSediment(x, y) {
        if (this.sediment.length > 0) {
            const p = this.sediment.pop();
            p.x = x; p.y = y; p.vx = -0.5 - Math.random() * 0.5;
            p.vy = 0.2 + Math.random() * 0.3; p.life = 1; p.alpha = 0.6;
            return p;
        }
        return new SedimentParticle(x, y);
    },

    releaseSediment(p) {
        if (this.sediment.length < this.maxSize) this.sediment.push(p);
    }
};

let currentData = {
    flow_rate: 0, efficiency: 0, water_lifted: 0, power_output: 0, water_level: 0.35,
    filling_efficiency: 1.0, sediment_thickness: 0, effective_depth: 0.8,
    total_irrigation_volume: 0, total_operation_hours: 0, manning_n: 0.03,
    critical_speed: 15, speed_status: 'normal', sediment_severity: 'clean', optimal_speed: 0
};

let systemState = {
    session_id: null, sequence_number: 0,
    total_irrigation_volume: 0, total_operation_hours: 0, sediment_thickness: 0
};

class WaterParticle {
    constructor(x, y, speed) {
        this.x = x; this.y = y; this.baseSpeed = speed; this.speed = speed;
        this.size = 3 + Math.random() * 3; this.alpha = 0.6 + Math.random() * 0.4;
        this.wobble = Math.random() * Math.PI * 2; this.wobbleSpeed = 0.05 + Math.random() * 0.05;
    }
    update(flowIntensity) {
        this.speed = this.baseSpeed * (0.8 + flowIntensity * 0.4);
        this.x += this.speed; this.wobble += this.wobbleSpeed;
        this.y += Math.sin(this.wobble) * 0.3;
        if (this.x > canvas.width + 20) { this.x = -20; this.y = 420 + Math.random() * 40; }
    }
    draw() {
        ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(100, 180, 255, ${this.alpha})`; ctx.fill();
    }
}

class SedimentParticle {
    constructor(x, y) {
        this.x = x; this.y = y; this.vx = -0.5 - Math.random() * 0.5;
        this.vy = 0.2 + Math.random() * 0.3; this.size = 1 + Math.random() * 2;
        this.alpha = 0.6; this.life = 1;
    }
    update() { this.x += this.vx; this.y += this.vy; this.vy += 0.02; this.life -= 0.003; if (this.y > 470) this.life = 0; }
    draw() { if (this.life <= 0) return; ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2); ctx.fillStyle = `rgba(139, 90, 43, ${this.alpha * this.life})`; ctx.fill(); }
}

class LiftedDrop {
    constructor(x, y, targetY, scale = 1) {
        this.x = x; this.y = y; this.targetY = targetY; this.startY = y;
        this.progress = 0; this.size = (2 + Math.random() * 2) * scale; this.alpha = 0.8; this.active = true;
    }
    update() { this.progress += 0.02; if (this.progress >= 1) this.active = false; this.y = this.startY + (this.targetY - this.startY) * this.progress; this.x += 2; }
    draw() { if (!this.active) return; ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2); ctx.fillStyle = `rgba(100, 200, 255, ${this.alpha * (1 - this.progress * 0.5)})`; ctx.fill(); }
}

class IrrigationParticle {
    constructor(x, y, scale = 1) {
        this.x = x; this.y = y; this.vx = -1 - Math.random() * 2; this.vy = 0.5 + Math.random() * 1;
        this.size = (2 + Math.random() * 3) * scale; this.alpha = 0.9; this.life = 1;
    }
    update() { this.x += this.vx; this.y += this.vy; this.vy += 0.05; this.life -= 0.01; this.alpha = this.life; if (this.y > 520) this.life = 0; }
    draw() { if (this.life <= 0) return; ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2); ctx.fillStyle = `rgba(100, 200, 255, ${this.alpha})`; ctx.fill(); }
}

function initWaterParticles() {
    waterParticles = [];
    for (let i = 0; i < 80; i++) waterParticles.push(new WaterParticle(Math.random() * canvas.width, 420 + Math.random() * 40, 1 + Math.random() * 2));
}

function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, 300);
    g.addColorStop(0, '#87CEEB'); g.addColorStop(1, '#E0F4FF'); ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, 300);
    ctx.fillStyle = '#FFD700'; ctx.beginPath(); ctx.arc(750, 80, 40, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.3)'; ctx.lineWidth = 2;
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(750 + Math.cos(a) * 50, 80 + Math.sin(a) * 50); ctx.lineTo(750 + Math.cos(a) * 70, 80 + Math.sin(a) * 70); ctx.stroke(); }
    drawCloud(100, 60, 1); drawCloud(300, 100, 0.8); drawCloud(550, 50, 1.2);
    ctx.fillStyle = '#7CB342'; ctx.beginPath();
    ctx.moveTo(0, 280); ctx.quadraticCurveTo(150, 180, 300, 260); ctx.quadraticCurveTo(450, 200, 600, 250); ctx.quadraticCurveTo(750, 180, 900, 270);
    ctx.lineTo(900, 350); ctx.lineTo(0, 350); ctx.closePath(); ctx.fill();
    const gg = ctx.createLinearGradient(0, 350, 0, canvas.height); gg.addColorStop(0, '#8B7355'); gg.addColorStop(0.3, '#6B8E23'); gg.addColorStop(1, '#556B2F');
    ctx.fillStyle = gg; ctx.fillRect(0, 350, canvas.width, canvas.height - 350);
    for (let i = 0; i < 30; i++) drawGrass(Math.random() * canvas.width, 360 + Math.random() * 30);
}

function drawCloud(x, y, s) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'; ctx.beginPath();
    ctx.arc(x, y, 25 * s, 0, Math.PI * 2); ctx.arc(x + 30 * s, y - 10 * s, 30 * s, 0, Math.PI * 2);
    ctx.arc(x + 60 * s, y, 25 * s, 0, Math.PI * 2); ctx.arc(x + 30 * s, y + 10 * s, 20 * s, 0, Math.PI * 2); ctx.fill();
}

function drawGrass(x, y) {
    ctx.strokeStyle = '#228B22'; ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(x + i * 5, y); ctx.quadraticCurveTo(x + i * 5 + 3, y - 15, x + i * 5 + 5, y - 20); ctx.stroke(); }
}

function drawChannel() {
    const cY = 400, cH = 80;
    const sedH = (currentData.sediment_thickness / 0.5) * 60;
    ctx.fillStyle = '#8B7355'; ctx.fillRect(0, cY - 10, canvas.width, 10); ctx.fillRect(0, cY + cH, canvas.width, 15);
    ctx.fillStyle = '#6B5344'; ctx.fillRect(0, cY - 10, 50, cH + 25); ctx.fillRect(canvas.width - 50, cY - 10, 50, cH + 25);
    ctx.fillStyle = '#A0522D'; ctx.fillRect(0, cY, 40, cH); ctx.fillRect(canvas.width - 40, cY, 40, cH);
    if (sedH > 2) {
        const sg = ctx.createLinearGradient(0, cY + cH - sedH, 0, cY + cH);
        sg.addColorStop(0, '#D2691E'); sg.addColorStop(0.5, '#8B4513'); sg.addColorStop(1, '#5D4037');
        ctx.fillStyle = sg; ctx.fillRect(40, cY + cH - sedH, canvas.width - 80, sedH);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
        for (let i = 0; i < 20; i++) { ctx.beginPath(); ctx.arc(50 + Math.random() * (canvas.width - 100), cY + cH - sedH + Math.random() * sedH, 1 + Math.random() * 2, 0, Math.PI * 2); ctx.fill(); }
    }
    const wTop = cY, wBot = cY + cH - sedH, wH = wBot - wTop;
    const wg = ctx.createLinearGradient(0, wTop, 0, wBot);
    wg.addColorStop(0, 'rgba(64, 164, 223, 0.8)'); wg.addColorStop(0.5, 'rgba(100, 180, 255, 0.9)'); wg.addColorStop(1, 'rgba(30, 100, 180, 0.8)');
    ctx.fillStyle = wg; ctx.fillRect(40, wTop, canvas.width - 80, wH);
    if (currentData.sediment_thickness > 0.05) { ctx.fillStyle = 'rgba(139, 90, 43, 0.3)'; ctx.fillRect(40, wBot - 10, canvas.width - 80, 10); }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)'; ctx.lineWidth = 1;
    for (let i = 0; i < 5; i++) {
        const wy = wTop + 10 + i * 12;
        if (wy < wBot - 5) { ctx.beginPath(); for (let x = 40; x < canvas.width - 40; x += 5) { const y = wy + Math.sin((x + wheelAngle * 10) * 0.05) * 3; if (x === 40) ctx.moveTo(x, y); else ctx.lineTo(x, y); } ctx.stroke(); }
    }
    if (currentData.sediment_thickness > 0.02) { ctx.fillStyle = '#FFA500'; ctx.font = 'bold 12px Microsoft YaHei'; ctx.fillText(`淤积: ${(currentData.sediment_thickness * 100).toFixed(1)}cm`, 60, wBot - 5); }
}

function drawWaterwheel() {
    const cx = 450, cy = 380, r = 120, ar = 20;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(wheelAngle);
    ctx.fillStyle = '#8B4513'; ctx.beginPath(); ctx.arc(0, 0, r + 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#A0522D'; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#654321'; ctx.beginPath(); ctx.arc(0, 0, r - 15, 0, Math.PI * 2); ctx.fill();
    const bc = 8, fe = currentData.filling_efficiency;
    for (let i = 0; i < bc; i++) {
        const a = (i / bc) * Math.PI * 2, bx = Math.cos(a) * r, by = Math.sin(a) * r;
        ctx.save(); ctx.translate(bx, by); ctx.rotate(a + Math.PI / 2);
        ctx.fillStyle = '#8B4513'; ctx.beginPath(); ctx.moveTo(-15, 0); ctx.lineTo(-12, 30); ctx.lineTo(12, 30); ctx.lineTo(15, 0); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#654321'; ctx.lineWidth = 2; ctx.stroke();
        const bd = 25, bwl = (by > 80 ? 0.8 : (by > 50 ? 0.5 : (by > 0 ? 0.2 : 0))) * fe;
        if (bwl > 0.01) {
            ctx.fillStyle = `rgba(100, 180, 255, ${0.5 + bwl * 0.4})`; ctx.beginPath();
            ctx.moveTo(-12, 30); ctx.lineTo(-12, 30 - bd * bwl); ctx.lineTo(12, 30 - bd * bwl); ctx.lineTo(12, 30); ctx.closePath(); ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(-12, 30 - bd * bwl); ctx.lineTo(12, 30 - bd * bwl); ctx.stroke();
        }
        ctx.restore();
    }
    ctx.strokeStyle = '#8B4513'; ctx.lineWidth = 8;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 25, Math.sin(a) * 25); ctx.lineTo(Math.cos(a) * (r - 20), Math.sin(a) * (r - 20)); ctx.stroke(); }
    const ag = ctx.createRadialGradient(0, 0, 0, 0, 0, ar); ag.addColorStop(0, '#4A4A4A'); ag.addColorStop(0.7, '#6B6B6B'); ag.addColorStop(1, '#3A3A3A');
    ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(0, 0, ar, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2A2A2A'; ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#5D4037'; ctx.fillRect(cx - 8, cy, 16, 150); ctx.fillRect(cx - 100, cy + 130, 200, 20);
    ctx.fillStyle = '#4E342E';
    ctx.beginPath(); ctx.moveTo(cx - 100, cy + 150); ctx.lineTo(cx - 130, cy + 200); ctx.lineTo(cx - 70, cy + 200); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx + 100, cy + 150); ctx.lineTo(cx + 130, cy + 200); ctx.lineTo(cx + 70, cy + 200); ctx.closePath(); ctx.fill();
}

function drawIrrigationArea() {
    const fy = 500, fh = 90;
    ctx.fillStyle = '#6B8E23'; ctx.fillRect(600, fy, 280, fh);
    ctx.strokeStyle = '#556B2F'; ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(600, fy + 15 + i * 18); ctx.lineTo(880, fy + 15 + i * 18); ctx.stroke(); }
    const fi = currentData.flow_rate / 0.5, sf = Math.max(0, 1 - currentData.sediment_thickness * 2), afi = fi * sf;
    ctx.fillStyle = `rgba(100, 180, 255, ${0.2 + afi * 0.4})`;
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(600, fy + 5 + i * 22); ctx.lineTo(620, fy + 5 + i * 22); ctx.lineTo(880, fy + 18 + i * 22); ctx.lineTo(600, fy + 18 + i * 22); ctx.closePath(); ctx.fill(); }
    const ch = Math.max(0.3, 1 - currentData.sediment_thickness * 1.5);
    const cc = [`rgba(34, 139, 34, ${ch})`, `rgba(50, 205, 50, ${ch})`, `rgba(0, 100, 0, ${ch})`];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 12; c++) { const cx2 = 630 + c * 20, cy2 = fy + 25 + r * 28; ctx.fillStyle = cc[r % 3]; ctx.beginPath(); ctx.moveTo(cx2, cy2 + 15); ctx.lineTo(cx2 - 5, cy2 + 5); ctx.lineTo(cx2, cy2); ctx.lineTo(cx2 + 5, cy2 + 5); ctx.closePath(); ctx.fill(); }
    ctx.fillStyle = '#8B4513'; ctx.font = 'bold 16px Microsoft YaHei'; ctx.fillText('🌾 灌溉农田', 700, 560);
    if (ch < 0.7) { ctx.fillStyle = '#FF6347'; ctx.font = 'bold 11px Microsoft YaHei'; ctx.fillText('⚠️ 淤积影响作物长势', 680, 580); }
}

function drawWaterFlow() {
    const fi = currentData.flow_rate / 0.5, fe = currentData.filling_efficiency;
    waterParticles.forEach(p => { p.update(fi); p.draw(); });
    if (wheelSpeed > 0 && fe > 0.1) {
        const dc = (wheelSpeed / 30) * fe, dn = Math.ceil(dc * 3);
        for (let d = 0; d < dn; d++) if (Math.random() < dc / dn) {
            const ba = wheelAngle - Math.PI / 2 + Math.random() * 0.3, dx = 450 + Math.cos(ba) * 120, dy = 380 + Math.sin(ba) * 120;
            if (dy < 400) liftedWaterDrops.push(new LiftedDrop(dx, dy, 520, fe));
        }
    }
    if (currentData.sediment_thickness > 0.01 && Math.random() < currentData.sediment_thickness * 0.5)
        sedimentParticles.push(new SedimentParticle(200 + Math.random() * 600, 410 + Math.random() * 20));
    sedimentParticles = sedimentParticles.filter(p => p.life > 0); sedimentParticles.forEach(p => { p.update(); p.draw(); });
    liftedWaterDrops = liftedWaterDrops.filter(d => d.active); liftedWaterDrops.forEach(d => { d.update(); d.draw(); });
    if (wheelSpeed > 0 && currentData.flow_rate > 0.05 && Math.random() < currentData.flow_rate * 2 * fe)
        irrigationParticles.push(new IrrigationParticle(600, 480 + Math.random() * 20, fe));
    irrigationParticles = irrigationParticles.filter(p => p.life > 0); irrigationParticles.forEach(p => { p.update(); p.draw(); });
}

function drawInfoPanel() {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'; ctx.fillRect(10, 10, 280, 155);
    ctx.strokeStyle = '#64d8ff'; ctx.lineWidth = 2; ctx.strokeRect(10, 10, 280, 155);
    ctx.fillStyle = '#64d8ff'; ctx.font = 'bold 14px Microsoft YaHei'; ctx.fillText('📊 古代水利引擎 - 实时参数', 20, 35);
    ctx.fillStyle = '#ffffff'; ctx.font = '12px Microsoft YaHei';
    ctx.fillText(`水车转速: ${wheelSpeed.toFixed(1)} RPM`, 20, 58);
    ctx.fillText(`渠道宽度: ${channelWidth.toFixed(1)} m`, 20, 78);
    ctx.fillText(`充水效率: ${(currentData.filling_efficiency * 100).toFixed(1)}%`, 20, 98);
    ctx.fillText(`淤积厚度: ${(currentData.sediment_thickness * 100).toFixed(1)} cm [${currentData.sediment_severity}]`, 20, 118);
    ctx.fillText(`累计灌溉: ${currentData.total_irrigation_volume.toFixed(1)} m³`, 20, 138);
    if (currentData.optimal_speed) {
        ctx.fillStyle = '#ffd700'; ctx.fillText(`最优转速: ${currentData.optimal_speed.toFixed(1)} RPM`, 20, 155);
    }
    const ss = document.getElementById('speedStatus');
    const statusMap = { normal: ['正常', 'badge-good'], high: ['偏高', 'badge-warning'], over: ['过高', 'badge-danger'], stopped: ['停止', 'badge-danger'] };
    const [txt, cls] = statusMap[currentData.speed_status] || ['正常', 'badge-good'];
    ss.textContent = txt; ss.className = 'status-badge ' + cls;
}

function drawFlowCurve() {
    if (flowHistory.length < 2) return;
    const pad = 30, w = curveCanvas.width - pad * 2, h = curveCanvas.height - pad * 2;
    curveCtx.clearRect(0, 0, curveCanvas.width, curveCanvas.height);
    curveCtx.fillStyle = 'rgba(0, 0, 0, 0.3)'; curveCtx.fillRect(0, 0, curveCanvas.width, curveCanvas.height);
    curveCtx.strokeStyle = 'rgba(100, 216, 255, 0.2)'; curveCtx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { const y = pad + (h / 4) * i; curveCtx.beginPath(); curveCtx.moveTo(pad, y); curveCtx.lineTo(curveCanvas.width - pad, y); curveCtx.stroke(); }
    const mf = Math.max(...flowHistory.map(d => d.flow), 0.001);
    curveCtx.fillStyle = '#64d8ff'; curveCtx.font = '10px Arial';
    curveCtx.fillText(mf.toFixed(2), 5, pad + 5); curveCtx.fillText('0', 5, curveCanvas.height - pad + 5);
    const grd = curveCtx.createLinearGradient(0, pad, 0, pad + h);
    grd.addColorStop(0, 'rgba(100, 216, 255, 0.8)'); grd.addColorStop(1, 'rgba(100, 216, 255, 0.1)');
    curveCtx.beginPath(); curveCtx.moveTo(pad, pad + h);
    flowHistory.forEach((d, i) => { const x = pad + (i / (flowHistory.length - 1)) * w, y = pad + h - (d.flow / mf) * h; curveCtx.lineTo(x, y); });
    curveCtx.lineTo(pad + w, pad + h); curveCtx.closePath(); curveCtx.fillStyle = grd; curveCtx.fill();
    curveCtx.strokeStyle = '#64d8ff'; curveCtx.lineWidth = 2; curveCtx.beginPath();
    flowHistory.forEach((d, i) => { const x = pad + (i / (flowHistory.length - 1)) * w, y = pad + h - (d.flow / mf) * h; if (i === 0) curveCtx.moveTo(x, y); else curveCtx.lineTo(x, y); });
    curveCtx.stroke();
    if (flowHistory.length > 0) {
        const last = flowHistory[flowHistory.length - 1], lx = pad + w, ly = pad + h - (last.flow / mf) * h;
        curveCtx.fillStyle = '#48bb78'; curveCtx.beginPath(); curveCtx.arc(lx, ly, 5, 0, Math.PI * 2); curveCtx.fill();
        curveCtx.strokeStyle = '#ffffff'; curveCtx.lineWidth = 2; curveCtx.stroke();
    }
    curveCtx.fillStyle = '#64d8ff'; curveCtx.font = 'bold 11px Microsoft YaHei'; curveCtx.fillText('时序流量 (m³/s)', pad, 15);
}

function drawCharacteristicCurve() {
    if (!characteristicCurve || !characteristicCurve.points || characteristicCurve.points.length < 2) return;
    const pts = characteristicCurve.points, pad = 40, w = characteristicCanvas.width - pad * 2, h = characteristicCanvas.height - pad * 2;
    charCtx.clearRect(0, 0, characteristicCanvas.width, characteristicCanvas.height);
    charCtx.fillStyle = 'rgba(0, 0, 0, 0.3)'; charCtx.fillRect(0, 0, characteristicCanvas.width, characteristicCanvas.height);

    charCtx.strokeStyle = 'rgba(255, 255, 255, 0.15)'; charCtx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { const y = pad + (h / 4) * i; charCtx.beginPath(); charCtx.moveTo(pad, y); charCtx.lineTo(pad + w, y); charCtx.stroke();
        const x = pad + (w / 4) * i; charCtx.beginPath(); charCtx.moveTo(x, pad); charCtx.lineTo(x, pad + h); charCtx.stroke(); }

    const mf = Math.max(...pts.map(p => p.flow_rate), 0.001);
    const me = Math.max(...pts.map(p => p.efficiency), 1);
    charCtx.fillStyle = '#a0aec0'; charCtx.font = '9px Arial';
    charCtx.fillText('0', pad - 10, pad + h + 12);
    charCtx.fillText('30', pad + w - 5, pad + h + 12);
    charCtx.fillText(mf.toFixed(3), 2, pad + 5);
    charCtx.fillText('RPM', pad + w / 2 - 10, pad + h + 25);

    const grd = charCtx.createLinearGradient(0, pad, 0, pad + h);
    grd.addColorStop(0, 'rgba(72, 187, 120, 0.4)'); grd.addColorStop(1, 'rgba(72, 187, 120, 0.02)');
    charCtx.beginPath(); charCtx.moveTo(pad, pad + h);
    pts.forEach((p, i) => { const x = pad + (p.speed / 30) * w, y = pad + h - (p.flow_rate / mf) * h; charCtx.lineTo(x, y); });
    charCtx.lineTo(pad + w, pad + h); charCtx.closePath(); charCtx.fillStyle = grd; charCtx.fill();

    charCtx.strokeStyle = '#48bb78'; charCtx.lineWidth = 2; charCtx.beginPath();
    pts.forEach((p, i) => { const x = pad + (p.speed / 30) * w, y = pad + h - (p.flow_rate / mf) * h; if (i === 0) charCtx.moveTo(x, y); else charCtx.lineTo(x, y); });
    charCtx.stroke();

    charCtx.strokeStyle = '#ffd700'; charCtx.lineWidth = 2; charCtx.setLineDash([4, 4]); charCtx.beginPath();
    pts.forEach((p, i) => { const x = pad + (p.speed / 30) * w, y = pad + h - (p.efficiency / me) * h; if (i === 0) charCtx.moveTo(x, y); else charCtx.lineTo(x, y); });
    charCtx.stroke(); charCtx.setLineDash([]);

    if (characteristicCurve.optimal_speed > 0) {
        const ox = pad + (characteristicCurve.optimal_speed / 30) * w;
        charCtx.strokeStyle = '#f56565'; charCtx.lineWidth = 1; charCtx.setLineDash([3, 3]);
        charCtx.beginPath(); charCtx.moveTo(ox, pad); charCtx.lineTo(ox, pad + h); charCtx.stroke();
        charCtx.setLineDash([]);
        charCtx.fillStyle = '#f56565'; charCtx.font = 'bold 9px Arial';
        charCtx.fillText(`最优${characteristicCurve.optimal_speed}RPM`, ox + 3, pad + 12);
    }

    const curX = pad + (wheelSpeed / 30) * w;
    charCtx.strokeStyle = 'rgba(100, 216, 255, 0.6)'; charCtx.lineWidth = 1; charCtx.setLineDash([2, 2]);
    charCtx.beginPath(); charCtx.moveTo(curX, pad); charCtx.lineTo(curX, pad + h); charCtx.stroke(); charCtx.setLineDash([]);
    charCtx.fillStyle = '#64d8ff'; charCtx.beginPath(); charCtx.arc(curX, pad + 5, 4, 0, Math.PI * 2); charCtx.fill();

    charCtx.fillStyle = '#48bb78'; charCtx.font = 'bold 10px Microsoft YaHei'; charCtx.fillText('流量', pad, 12);
    charCtx.fillStyle = '#ffd700'; charCtx.fillText('效率', pad + 35, 12);
    charCtx.fillStyle = '#f56565'; charCtx.fillText('最优', pad + 70, 12);
}

function updateDisplay(data) {
    currentData = data;
    const n = (v, d = 0) => v !== undefined && v !== null ? v : d;
    document.getElementById('flowRate').textContent = n(data.flow_rate).toFixed(3);
    document.getElementById('efficiency').textContent = n(data.efficiency).toFixed(1) + '%';
    document.getElementById('efficiencyFill').style.width = n(data.efficiency) + '%';
    document.getElementById('waterLifted').textContent = n(data.water_lifted).toFixed(4);
    document.getElementById('powerOutput').textContent = n(data.power_output).toFixed(3);
    document.getElementById('fillingEfficiency').textContent = (n(data.filling_efficiency) * 100).toFixed(0) + '%';
    document.getElementById('totalVolume').textContent = n(data.total_irrigation_volume).toFixed(0);
    document.getElementById('sedimentThickness').textContent = (n(data.sediment_thickness) * 100).toFixed(1) + ' cm';
    document.getElementById('sedimentFill').style.width = Math.min(n(data.sediment_thickness) * 200, 100) + '%';
    document.getElementById('effectiveDepth').textContent = n(data.effective_depth).toFixed(2);
    document.getElementById('manningN').textContent = n(data.manning_n).toFixed(3);
    document.getElementById('runHours').textContent = n(data.total_operation_hours).toFixed(2);
    document.getElementById('criticalSpeed').textContent = n(data.critical_speed, '-');
    document.getElementById('optimalSpeedDisplay').textContent = data.optimal_speed ? data.optimal_speed.toFixed(1) + ' RPM' : '-';
    document.getElementById('sedimentSeverity').textContent = severityLabel(data.sediment_severity);

    flowHistory.push({ flow: n(data.flow_rate), time: Date.now() });
    if (flowHistory.length > maxFlowHistory) flowHistory.shift();
    document.getElementById('dataPoints').textContent = flowHistory.length;
    if (flowHistory.length > 0) document.getElementById('avgFlow').textContent = (flowHistory.reduce((s, d) => s + d.flow, 0) / flowHistory.length).toFixed(3);

    drawFlowCurve();
    drawCharacteristicCurve();
}

function severityLabel(s) {
    const m = { clean: '清洁', light: '轻微淤积', moderate: '中度淤积', severe: '严重淤积' };
    return m[s] || s;
}

async function fetchSystemState() {
    try {
        const r = await fetch(`${API_BASE_URL}/state`); const s = await r.json();
        systemState = s; currentData.sediment_thickness = s.sediment_thickness;
        currentData.total_irrigation_volume = s.total_irrigation_volume;
        currentData.total_operation_hours = s.total_operation_hours;
        document.getElementById('sessionId').textContent = s.session_id;
        document.getElementById('sequenceNum').textContent = s.sequence_number;
    } catch (e) { console.log('无法获取系统状态'); }
}

let consecutiveErrors = 0;

async function fetchCalculation() {
    try {
        const r = await fetch(`${API_BASE_URL}/calculate?wheel_speed=${wheelSpeed}&channel_width=${channelWidth}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        updateDisplay(data);
        document.getElementById('sessionId').textContent = systemState.session_id || '-';
        consecutiveErrors = 0;
    } catch (e) {
        consecutiveErrors++;
        if (consecutiveErrors > 5) {
            console.log('计算请求连续失败，已暂停自动刷新');
        } else {
            console.log('计算请求失败:', e.message);
        }
    }
}

async function fetchCharacteristicCurve() {
    try {
        const r = await fetch(`${API_BASE_URL}/flow_curve?channel_width=${channelWidth}&steps=31`);
        characteristicCurve = await r.json();
        drawCharacteristicCurve();
    } catch (e) { console.log('特性曲线请求失败'); }
}

async function saveSnapshot() {
    try {
        const r = await fetch(`${API_BASE_URL}/snapshot`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                wheel_speed: wheelSpeed, channel_width: channelWidth,
                flow_rate: currentData.flow_rate, efficiency: currentData.efficiency,
                water_lifted: currentData.water_lifted, power_output: currentData.power_output,
                water_level: currentData.water_level, channel_flow: currentData.channel_flow,
                filling_efficiency: currentData.filling_efficiency, sediment_thickness: currentData.sediment_thickness,
                effective_depth: currentData.effective_depth, total_irrigation_volume: currentData.total_irrigation_volume,
                total_operation_hours: currentData.total_operation_hours, speed_status: currentData.speed_status,
                sediment_severity: currentData.sediment_severity, optimal_speed: currentData.optimal_speed
            })
        });
        const result = await r.json();
        if (result.success) { document.getElementById('sequenceNum').textContent = systemState.sequence_number + 1; loadHistory(); }
    } catch (e) { console.log('快照保存失败'); }
}

async function loadHistory() {
    try {
        const r = await fetch(`${API_BASE_URL}/snapshots?limit=20`); const snaps = await r.json();
        const hl = document.getElementById('historyList'); hl.innerHTML = '';
        snaps.forEach(s => {
            const item = document.createElement('div'); item.className = 'history-item';
            item.innerHTML = `<div style="color: #64d8ff; margin-bottom: 4px;">#${s.id} [${s.sequence_number}] - ${new Date(s.timestamp).toLocaleString()}</div>
                <div style="color: #a0aec0;">转速: ${s.wheel_speed.toFixed(1)} RPM | 流量: ${s.flow_rate.toFixed(3)} m³/s | 效率: ${s.efficiency.toFixed(1)}%<br>淤积: ${(s.sediment_thickness * 100).toFixed(1)} cm | 累计: ${s.total_irrigation_volume.toFixed(0)} m³</div>`;
            hl.appendChild(item);
        });
    } catch (e) { console.log('无法加载历史'); }
}

async function clearSediment() {
    try {
        const r = await fetch(`${API_BASE_URL}/clear_sediment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }});
        const result = await r.json();
        if (result.success) { currentData.sediment_thickness = 0; fetchCalculation(); fetchCharacteristicCurve(); }
    } catch (e) { currentData.sediment_thickness = 0; fetchCalculation(); }
}

async function newSession() {
    try {
        const r = await fetch(`${API_BASE_URL}/new_session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }});
        const result = await r.json();
        if (result.success) { systemState.session_id = result.session_id; systemState.sequence_number = 0; flowHistory = [];
            document.getElementById('sessionId').textContent = result.session_id; document.getElementById('sequenceNum').textContent = '0'; }
    } catch (e) { systemState.session_id = Date.now(); systemState.sequence_number = 0; flowHistory = []; }
}

async function saveCharacteristicCurve() {
    if (!characteristicCurve) { alert('请先加载特性曲线'); return; }
    try {
        await fetch(`${API_BASE_URL}/flow_curve/save`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                channel_width: characteristicCurve.channel_width,
                sediment_thickness: characteristicCurve.sediment_thickness,
                curve_data: characteristicCurve.points,
                optimal_speed: characteristicCurve.optimal_speed,
                max_flow: characteristicCurve.max_flow
            })
        });
        alert('✅ 转速-流量特性曲线已保存');
    } catch (e) { console.log('曲线保存失败'); }
}

async function showTimeSeries() {
    try {
        const r = await fetch(`${API_BASE_URL}/snapshots/timeseries?session_id=${systemState.session_id}&limit=100`);
        const data = await r.json();
        if (data.statistics && data.statistics.data_points > 0) {
            const s = data.statistics;
            alert(`📊 流量曲线分析报告\n\n数据点: ${s.data_points}\n平均流量: ${s.avg_flow.toFixed(4)} m³/s\n最大流量: ${s.max_flow.toFixed(4)} m³/s\n最小流量: ${s.min_flow.toFixed(4)} m³/s\n平均效率: ${s.avg_efficiency.toFixed(1)}%\n累计灌溉: ${s.total_volume.toFixed(1)} m³`);
        }
    } catch (e) { console.log('无法获取时序数据'); }
}

async function showSessions() {
    try {
        const r = await fetch(`${API_BASE_URL}/sessions`); const sessions = await r.json();
        if (sessions.length > 0) { let m = '📁 历史会话\n\n'; sessions.forEach((s, i) => { m += `会话${i + 1}: ${s.session_id}\n快照: ${s.snapshot_count} | 灌溉: ${(s.total_volume || 0).toFixed(0)} m³ | 效率: ${(s.avg_efficiency || 0).toFixed(1)}%\n\n`; }); alert(m); }
    } catch (e) { console.log('无法获取会话'); }
}

function animate(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const deltaTime = timestamp - lastTime;
    lastTime = timestamp;

    frameCount++;
    if (timestamp - lastFpsUpdate >= 1000) {
        fps = frameCount;
        frameCount = 0;
        lastFpsUpdate = timestamp;
    }

    const targetDelta = 1000 / 60;
    if (deltaTime < targetDelta * 0.8) {
        requestAnimationFrame(animate);
        return;
    }

    wheelAngle += (wheelSpeed / 60) * 0.05 * (deltaTime / 16.67);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawBackground(); drawChannel(); drawWaterwheel(); drawWaterFlow(); drawIrrigationArea(); drawInfoPanel();
    
    ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.font = '11px Arial';
    ctx.fillText(`FPS: ${fps}`, canvas.width - 60, 25);

    requestAnimationFrame(animate);
}

document.getElementById('wheelSpeed').addEventListener('input', (e) => {
    wheelSpeed = parseFloat(e.target.value);
    document.getElementById('speedValue').textContent = wheelSpeed.toFixed(1) + ' RPM';
    fetchCalculation();
});

document.getElementById('channelWidth').addEventListener('input', (e) => {
    channelWidth = parseFloat(e.target.value);
    document.getElementById('widthValue').textContent = channelWidth.toFixed(1) + ' m';
    fetchCalculation(); fetchCharacteristicCurve();
});

document.getElementById('snapshotBtn').addEventListener('click', saveSnapshot);
document.getElementById('historyBtn').addEventListener('click', loadHistory);
document.getElementById('clearSedimentBtn').addEventListener('click', clearSediment);
document.getElementById('newSessionBtn').addEventListener('click', newSession);
document.getElementById('showCurveBtn').addEventListener('click', showTimeSeries);
document.getElementById('sessionsBtn').addEventListener('click', showSessions);
document.getElementById('saveCurveBtn').addEventListener('click', saveCharacteristicCurve);

initWaterParticles();
fetchSystemState().then(() => { fetchCalculation(); fetchCharacteristicCurve(); loadHistory(); animate(); });
setInterval(fetchCalculation, 1000);
