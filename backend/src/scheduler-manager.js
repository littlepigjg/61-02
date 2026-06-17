const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

class SchedulerManager extends EventEmitter {
  constructor(channelManager, dataDir) {
    super();
    this.channelManager = channelManager;
    this.dataDir = path.resolve(dataDir || path.join(__dirname, '../data'));
    this.rulesFile = path.join(this.dataDir, 'schedule-rules.json');
    this.rules = new Map();
    this.timer = null;
    this.checkInterval = 500;
    this.lastCheckedMinute = new Map();
    this.defaultTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';

    this._ensureDataDir();
  }

  _ensureDataDir() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  init() {
    this._loadRules();
    this._startScheduler();
    console.log(`[Scheduler] 定时任务调度器已启动，时区: ${this.defaultTimezone}`);
    console.log(`[Scheduler] 当前已加载 ${this.rules.size} 条定时规则`);
  }

  shutdown() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this._saveRules();
    console.log('[Scheduler] 定时任务调度器已关闭');
  }

  _loadRules() {
    this.rules.clear();
    this.lastCheckedMinute.clear();

    if (fs.existsSync(this.rulesFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.rulesFile, 'utf8'));
        if (Array.isArray(data)) {
          for (const rule of data) {
            if (rule && rule.id) {
              this.rules.set(rule.id, this._normalizeRule(rule));
            }
          }
        }
      } catch (e) {
        console.error('[Scheduler] 加载定时规则失败:', e.message);
      }
    }
  }

  _saveRules() {
    try {
      const rulesArray = Array.from(this.rules.values());
      fs.writeFileSync(this.rulesFile, JSON.stringify(rulesArray, null, 2), 'utf8');
    } catch (e) {
      console.error('[Scheduler] 保存定时规则失败:', e.message);
    }
  }

  _normalizeRule(rule) {
    return {
      id: rule.id,
      name: rule.name || '未命名规则',
      enabled: rule.enabled !== false,
      triggerTime: rule.triggerTime || '08:00',
      timezone: rule.timezone || this.defaultTimezone,
      channelId: rule.channelId,
      trackRange: rule.trackRange || { type: 'all' },
      volume: rule.volume !== undefined ? Math.max(0, Math.min(1, rule.volume)) : 1.0,
      weekdays: rule.weekdays || [0, 1, 2, 3, 4, 5, 6],
      createdAt: rule.createdAt || Date.now(),
      updatedAt: rule.updatedAt || Date.now(),
      lastTriggered: rule.lastTriggered || null
    };
  }

  _validateRule(rule) {
    const errors = [];

    if (!rule.channelId) {
      errors.push('channelId 是必填项');
    } else {
      const channel = this.channelManager.getChannel(rule.channelId);
      if (!channel) {
        errors.push(`频道 ${rule.channelId} 不存在`);
      }
    }

    if (!rule.triggerTime || !/^\d{2}:\d{2}$/.test(rule.triggerTime)) {
      errors.push('triggerTime 格式错误，应为 HH:mm');
    } else {
      const [h, m] = rule.triggerTime.split(':').map(Number);
      if (h < 0 || h > 23 || m < 0 || m > 59) {
        errors.push('triggerTime 时间范围无效');
      }
    }

    if (rule.trackRange) {
      const tr = rule.trackRange;
      if (tr.type === 'range') {
        if (tr.startIndex === undefined || tr.endIndex === undefined) {
          errors.push('trackRange.range 需要 startIndex 和 endIndex');
        }
      } else if (tr.type === 'specific') {
        if (!Array.isArray(tr.indices) || tr.indices.length === 0) {
          errors.push('trackRange.specific 需要非空的 indices 数组');
        }
      } else if (tr.type !== 'all' && tr.type !== 'shuffle') {
        errors.push('trackRange.type 必须是 all, range, specific, shuffle 之一');
      }
    }

    if (rule.volume !== undefined && (rule.volume < 0 || rule.volume > 1)) {
      errors.push('volume 必须在 0 到 1 之间');
    }

    if (rule.weekdays) {
      if (!Array.isArray(rule.weekdays)) {
        errors.push('weekdays 必须是数组');
      } else {
        for (const d of rule.weekdays) {
          if (d < 0 || d > 6) {
            errors.push('weekdays 元素必须在 0-6 之间');
            break;
          }
        }
      }
    }

    return errors;
  }

  _startScheduler() {
    this.timer = setInterval(() => {
      this._checkAndTrigger();
    }, this.checkInterval);
  }

  _checkAndTrigger() {
    const now = new Date();

    for (const [ruleId, rule] of this.rules.entries()) {
      if (!rule.enabled) continue;

      const tzNow = this._convertToTimezone(now, rule.timezone);
      const currentHour = tzNow.getHours();
      const currentMinute = tzNow.getMinutes();
      const currentWeekday = tzNow.getDay();
      const currentDateStr = tzNow.toDateString();

      const [triggerHour, triggerMinute] = rule.triggerTime.split(':').map(Number);
      const lastKey = `${ruleId}-${currentDateStr}`;

      if (this.lastCheckedMinute.get(lastKey)) continue;

      if (
        currentHour === triggerHour &&
        currentMinute === triggerMinute &&
        rule.weekdays.includes(currentWeekday)
      ) {
        this.lastCheckedMinute.set(lastKey, true);
        setTimeout(() => {
          this._executeRule(rule);
        }, 0);
      }
    }
  }

  _convertToTimezone(date, timezone) {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      });

      const parts = formatter.formatToParts(date);
      const get = (type) => parts.find(p => p.type === type)?.value;

      const tzDate = new Date(
        parseInt(get('year')),
        parseInt(get('month')) - 1,
        parseInt(get('day')),
        parseInt(get('hour')),
        parseInt(get('minute')),
        parseInt(get('second'))
      );

      return tzDate;
    } catch (e) {
      console.warn(`[Scheduler] 时区转换失败 (${timezone})，使用本地时间`);
      return date;
    }
  }

  _executeRule(rule) {
    console.log(`[Scheduler] 触发定时规则: ${rule.name} (${rule.id})`);

    const channel = this.channelManager.getChannel(rule.channelId);
    if (!channel) {
      console.error(`[Scheduler] 频道 ${rule.channelId} 不存在，跳过执行`);
      return;
    }

    const playlist = this.channelManager.getPlaylist(rule.channelId);
    if (playlist.length === 0) {
      console.error(`[Scheduler] 频道 ${rule.channelId} 播放列表为空，跳过执行`);
      return;
    }

    let targetIndex = 0;
    const tr = rule.trackRange;

    if (tr.type === 'range') {
      const start = Math.max(0, Math.min(tr.startIndex, playlist.length - 1));
      const end = Math.max(start, Math.min(tr.endIndex, playlist.length - 1));
      targetIndex = start;
      console.log(`[Scheduler] 播放范围: 索引 ${start}-${end}，从 ${start} 开始`);
    } else if (tr.type === 'specific' && tr.indices && tr.indices.length > 0) {
      const validIndices = tr.indices.filter(i => i >= 0 && i < playlist.length);
      if (validIndices.length > 0) {
        targetIndex = validIndices[0];
        console.log(`[Scheduler] 播放指定曲目: 索引 ${validIndices.join(', ')}，从 ${targetIndex} 开始`);
      }
    } else if (tr.type === 'shuffle') {
      targetIndex = Math.floor(Math.random() * playlist.length);
      console.log(`[Scheduler] 随机播放: 索引 ${targetIndex}`);
    } else {
      targetIndex = 0;
      console.log(`[Scheduler] 播放全部: 从索引 0 开始`);
    }

    if (rule.volume !== undefined) {
      this.channelManager.setVolume(rule.channelId, rule.volume);
      console.log(`[Scheduler] 设置音量: ${rule.volume}`);
    }

    this.channelManager.play(rule.channelId, targetIndex);

    rule.lastTriggered = Date.now();
    rule.updatedAt = Date.now();
    this._saveRules();

    this.emit('ruleTriggered', rule);
    console.log(`[Scheduler] 规则执行完成: ${rule.name}`);
  }

  getAllRules() {
    return Array.from(this.rules.values()).map(r => this._toPublicRule(r));
  }

  getActiveRules() {
    return this.getAllRules().filter(r => r.enabled);
  }

  getRule(id) {
    const rule = this.rules.get(id);
    return rule ? this._toPublicRule(rule) : null;
  }

  createRule(ruleData) {
    const errors = this._validateRule(ruleData);
    if (errors.length > 0) {
      return { success: false, errors };
    }

    const id = 'rule_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
    const rule = this._normalizeRule({
      ...ruleData,
      id,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastTriggered: null
    });

    this.rules.set(id, rule);
    this._saveRules();

    this.emit('ruleCreated', rule);
    console.log(`[Scheduler] 创建定时规则: ${rule.name} (${id})`);

    return { success: true, rule: this._toPublicRule(rule) };
  }

  updateRule(id, updates) {
    const rule = this.rules.get(id);
    if (!rule) {
      return { success: false, error: '规则不存在' };
    }

    const merged = { ...rule, ...updates, id, updatedAt: Date.now() };
    const errors = this._validateRule(merged);
    if (errors.length > 0) {
      return { success: false, errors };
    }

    const normalized = this._normalizeRule(merged);
    normalized.createdAt = rule.createdAt;
    normalized.lastTriggered = rule.lastTriggered;
    this.rules.set(id, normalized);
    this._saveRules();

    this.emit('ruleUpdated', normalized);
    console.log(`[Scheduler] 更新定时规则: ${normalized.name} (${id})`);

    return { success: true, rule: this._toPublicRule(normalized) };
  }

  deleteRule(id) {
    if (!this.rules.has(id)) {
      return { success: false, error: '规则不存在' };
    }

    const rule = this.rules.get(id);
    this.rules.delete(id);
    this.lastCheckedMinute.forEach((_, key) => {
      if (key.startsWith(`${id}-`)) {
        this.lastCheckedMinute.delete(key);
      }
    });
    this._saveRules();

    this.emit('ruleDeleted', id);
    console.log(`[Scheduler] 删除定时规则: ${rule.name} (${id})`);

    return { success: true };
  }

  toggleRule(id, enabled) {
    const rule = this.rules.get(id);
    if (!rule) {
      return { success: false, error: '规则不存在' };
    }

    rule.enabled = enabled;
    rule.updatedAt = Date.now();
    this._saveRules();

    this.emit('ruleToggled', rule);
    console.log(`[Scheduler] ${enabled ? '启用' : '禁用'}定时规则: ${rule.name} (${id})`);

    return { success: true, rule: this._toPublicRule(rule) };
  }

  triggerRuleNow(id) {
    const rule = this.rules.get(id);
    if (!rule) {
      return { success: false, error: '规则不存在' };
    }

    this._executeRule(rule);
    return { success: true, rule: this._toPublicRule(rule) };
  }

  _toPublicRule(rule) {
    return {
      id: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      triggerTime: rule.triggerTime,
      timezone: rule.timezone,
      channelId: rule.channelId,
      trackRange: rule.trackRange,
      volume: rule.volume,
      weekdays: rule.weekdays,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
      lastTriggered: rule.lastTriggered
    };
  }
}

module.exports = SchedulerManager;
