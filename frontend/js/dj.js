class DJPanel {
  constructor() {
    this.currentChannel = null;
    this.ws = null;
    this.playlist = [];
    this.currentIndex = -1;
    this.isPlaying = false;
    this.channels = [];
    this.schedules = [];
    this.editingScheduleId = null;

    this.channelList = document.getElementById('channelList');
    this.djChannelName = document.getElementById('djChannelName');
    this.statusBadge = document.getElementById('statusBadge');
    this.nowPlaying = document.getElementById('nowPlaying');
    this.playPauseBtn = document.getElementById('playPauseBtn');
    this.prevBtn = document.getElementById('prevBtn');
    this.nextBtn = document.getElementById('nextBtn');
    this.channelVolume = document.getElementById('channelVolume');
    this.djListenerCount = document.getElementById('djListenerCount');
    this.playlistCount = document.getElementById('playlistCount');
    this.playlistEl = document.getElementById('playlist');
    this.scheduleList = document.getElementById('scheduleList');
    this.addScheduleBtn = document.getElementById('addScheduleBtn');
    this.scheduleModal = document.getElementById('scheduleModal');
    this.modalTitle = document.getElementById('modalTitle');
    this.modalClose = document.getElementById('modalClose');
    this.modalCancel = document.getElementById('modalCancel');
    this.modalSave = document.getElementById('modalSave');
    this.scheduleName = document.getElementById('scheduleName');
    this.scheduleTime = document.getElementById('scheduleTime');
    this.scheduleTimezone = document.getElementById('scheduleTimezone');
    this.scheduleChannel = document.getElementById('scheduleChannel');
    this.scheduleTrackRangeType = document.getElementById('scheduleTrackRangeType');
    this.trackRangeRow = document.getElementById('trackRangeRow');
    this.trackStartIndex = document.getElementById('trackStartIndex');
    this.trackEndIndex = document.getElementById('trackEndIndex');
    this.trackSpecificRow = document.getElementById('trackSpecificRow');
    this.trackSpecificIndices = document.getElementById('trackSpecificIndices');
    this.scheduleVolume = document.getElementById('scheduleVolume');
    this.volumeLabel = document.getElementById('volumeLabel');
    this.scheduleEnabled = document.getElementById('scheduleEnabled');

    this.init();
  }

  async init() {
    await this.loadChannels();
    await this.loadSchedules();
    this.bindEvents();
  }

  async loadChannels() {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/channels`);
      this.channels = await response.json();
      this.renderChannels(this.channels);
    } catch (err) {
      console.error('Failed to load channels:', err);
    }
  }

  renderChannels(channels) {
    this.channelList.innerHTML = channels.map(ch => `
      <div class="channel-item ${this.currentChannel === ch.id ? 'active' : ''}" data-id="${ch.id}">
        <h3><span class="channel-status ${ch.isPlaying ? 'playing' : ''}"></span>${ch.name}</h3>
        <p>${ch.description}</p>
        <div class="channel-meta">
          <span>👥 ${ch.listeners} 人在线</span>
          <span>${ch.isPlaying ? '播放中' : '已停止'}</span>
        </div>
      </div>
    `).join('');

    this.channelList.querySelectorAll('.channel-item').forEach(item => {
      item.addEventListener('click', () => {
        const channelId = item.dataset.id;
        this.selectChannel(channelId);
      });
    });
  }

  selectChannel(channelId) {
    if (this.currentChannel === channelId) return;

    if (this.ws) {
      this.ws.close();
    }

    this.currentChannel = channelId;
    this.connectWebSocket(channelId);
    this.loadPlaylist(channelId);
    this.loadChannels();
  }

  connectWebSocket(channelId) {
    this.ws = new WebSocket(CONFIG.WS_URL);

    this.ws.onopen = () => {
      this.ws.send(JSON.stringify({
        action: 'join',
        channelId: channelId
      }));
    };

    this.ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      this.handleWebSocketMessage(data);
    };

    this.ws.onclose = () => {
    };

    this.ws.onerror = (err) => {
      console.error('WebSocket error:', err);
    };
  }

  handleWebSocketMessage(data) {
    switch (data.type) {
      case 'status':
        this.handleStatus(data);
        break;
      case 'trackChange':
        this.handleTrackChange(data);
        break;
      case 'statusChange':
        this.handleStatusChange(data);
        break;
      case 'listenersChange':
        this.handleListenersChange(data);
        break;
      case 'volumeChange':
        this.handleVolumeChange(data);
        break;
    }
  }

  handleStatus(data) {
    this.djChannelName.textContent = data.name;
    this.isPlaying = data.isPlaying;
    this.currentIndex = data.currentIndex || -1;

    if (data.currentTrack) {
      this.nowPlaying.textContent = data.currentTrack.title;
    } else {
      this.nowPlaying.textContent = '--';
    }

    this.djListenerCount.textContent = data.listeners;

    if (data.playlist) {
      this.playlist = data.playlist;
      this.playlistCount.textContent = data.playlist.length;
      this.renderPlaylist();
    }

    this.updatePlayPauseButton();
    this.updateStatusBadge();
    this.channelVolume.value = Math.round((data.volume || 1) * 100);
  }

  handleTrackChange(data) {
    if (data.track) {
      this.nowPlaying.textContent = data.track.title;
      const idx = this.playlist.findIndex(t => t.filename === data.track.filename);
      if (idx >= 0) {
        this.currentIndex = idx;
      }
    }
    this.isPlaying = data.isPlaying;
    this.updatePlayPauseButton();
    this.updateStatusBadge();
    this.renderPlaylist();
  }

  handleStatusChange(data) {
    this.isPlaying = data.isPlaying;
    this.updatePlayPauseButton();
    this.updateStatusBadge();
  }

  handleListenersChange(data) {
    this.djListenerCount.textContent = data.listeners;
    this.loadChannels();
  }

  handleVolumeChange(data) {
    this.channelVolume.value = Math.round(data.volume * 100);
  }

  updatePlayPauseButton() {
    if (this.isPlaying) {
      this.playPauseBtn.textContent = '⏸';
    } else {
      this.playPauseBtn.textContent = '▶';
    }
  }

  updateStatusBadge() {
    this.statusBadge.classList.remove('playing', 'paused', 'stopped');
    if (this.isPlaying) {
      this.statusBadge.textContent = '播放中';
      this.statusBadge.classList.add('playing');
    } else if (this.currentIndex >= 0) {
      this.statusBadge.textContent = '已暂停';
      this.statusBadge.classList.add('paused');
    } else {
      this.statusBadge.textContent = '已停止';
      this.statusBadge.classList.add('stopped');
    }
  }

  async loadPlaylist(channelId) {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/channels/${channelId}/playlist`);
      const playlist = await response.json();
      this.playlist = playlist;
      this.playlistCount.textContent = playlist.length;
      this.renderPlaylist();
    } catch (err) {
      console.error('Failed to load playlist:', err);
    }
  }

  renderPlaylist() {
    if (this.playlist.length === 0) {
      this.playlistEl.innerHTML = '<div style="padding:20px;text-align:center;color:#666;">播放列表为空</div>';
      return;
    }

    this.playlistEl.innerHTML = this.playlist.map(track => `
      <div class="playlist-item ${track.index === this.currentIndex ? 'current' : ''}" data-index="${track.index}">
        <span class="track-index">${track.index === this.currentIndex ? '♪' : track.index + 1}</span>
        <span class="track-title">${track.title}</span>
      </div>
    `).join('');

    this.playlistEl.querySelectorAll('.playlist-item').forEach(item => {
      item.addEventListener('click', () => {
        const index = parseInt(item.dataset.index);
        this.playTrack(index);
      });
    });
  }

  sendControl(command, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.ws.send(JSON.stringify({
      action: 'control',
      channelId: this.currentChannel,
      command: command,
      params: params
    }));
  }

  playTrack(index) {
    this.sendControl('play', { index });
    this.currentIndex = index;
  }

  togglePlayPause() {
    if (this.isPlaying) {
      this.sendControl('pause');
    } else {
      if (this.currentIndex >= 0) {
        this.sendControl('resume');
      } else {
        this.sendControl('play');
      }
    }
  }

  nextTrack() {
    this.sendControl('next');
  }

  prevTrack() {
    this.sendControl('prev');
  }

  setVolume(value) {
    this.sendControl('volume', { volume: value / 100 });
  }

  async loadSchedules() {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/schedules`);
      this.schedules = await response.json();
      this.renderSchedules();
    } catch (err) {
      console.error('Failed to load schedules:', err);
    }
  }

  renderSchedules() {
    if (this.schedules.length === 0) {
      this.scheduleList.innerHTML = '<div class="empty-state">暂无定时任务，点击"新增"按钮创建</div>';
      return;
    }

    this.scheduleList.innerHTML = this.schedules.map(schedule => {
      const channel = this.channels.find(c => c.id === schedule.channelId);
      const weekdaysStr = this.getWeekdaysString(schedule.weekdays);
      const trackRangeStr = this.getTrackRangeString(schedule.trackRange);
      const lastTriggered = schedule.lastTriggered
        ? new Date(schedule.lastTriggered).toLocaleString('zh-CN')
        : '未触发';

      return `
        <div class="schedule-item ${schedule.enabled ? '' : 'disabled'}" data-id="${schedule.id}">
          <div class="schedule-item-header">
            <div class="schedule-item-title">
              <span class="schedule-status-dot ${schedule.enabled ? 'active' : 'inactive'}"></span>
              ${schedule.name}
            </div>
            <div class="schedule-item-actions">
              <button class="icon-btn" title="${schedule.enabled ? '禁用' : '启用'}" data-action="toggle">
                ${schedule.enabled ? '⏸' : '▶'}
              </button>
              <button class="icon-btn" title="立即触发" data-action="trigger">⚡</button>
              <button class="icon-btn" title="编辑" data-action="edit">✏️</button>
              <button class="icon-btn" title="删除" data-action="delete">🗑️</button>
            </div>
          </div>
          <div class="schedule-item-details">
            <div class="detail-row">
              <span class="detail-label">🕐 触发时间</span>
              <span class="detail-value">${schedule.triggerTime} (${schedule.timezone})</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">📻 目标频道</span>
              <span class="detail-value">${channel ? channel.name : schedule.channelId}</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">🎵 播放范围</span>
              <span class="detail-value">${trackRangeStr}</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">🔊 音量</span>
              <span class="detail-value">${Math.round(schedule.volume * 100)}%</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">📅 生效日</span>
              <span class="detail-value">${weekdaysStr}</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">⏰ 上次触发</span>
              <span class="detail-value">${lastTriggered}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    this.scheduleList.querySelectorAll('.schedule-item').forEach(item => {
      const id = item.dataset.id;
      item.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const action = btn.dataset.action;
          this.handleScheduleAction(id, action);
        });
      });
    });
  }

  getWeekdaysString(weekdays) {
    const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
    if (weekdays.length === 7) return '每天';
    if (weekdays.length === 5 && weekdays.every(d => d >= 1 && d <= 5)) return '工作日';
    if (weekdays.length === 2 && weekdays.includes(0) && weekdays.includes(6)) return '周末';
    return weekdays.map(d => '周' + dayNames[d]).join(', ');
  }

  getTrackRangeString(trackRange) {
    switch (trackRange.type) {
      case 'all': return '全部播放';
      case 'shuffle': return '随机播放';
      case 'range': return `索引 ${trackRange.startIndex} - ${trackRange.endIndex}`;
      case 'specific': return `指定: ${trackRange.indices.join(', ')}`;
      default: return '全部播放';
    }
  }

  populateChannelSelect() {
    this.scheduleChannel.innerHTML = this.channels.map(ch =>
      `<option value="${ch.id}">${ch.name}</option>`
    ).join('');
  }

  async handleScheduleAction(id, action) {
    const schedule = this.schedules.find(s => s.id === id);
    if (!schedule) return;

    switch (action) {
      case 'toggle':
        await this.toggleSchedule(id, !schedule.enabled);
        break;
      case 'trigger':
        if (confirm(`确定立即触发规则「${schedule.name}」吗？`)) {
          await this.triggerScheduleNow(id);
        }
        break;
      case 'edit':
        this.openScheduleModal(schedule);
        break;
      case 'delete':
        if (confirm(`确定删除规则「${schedule.name}」吗？此操作不可撤销。`)) {
          await this.deleteSchedule(id);
        }
        break;
    }
  }

  async toggleSchedule(id, enabled) {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/schedules/${id}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled })
      });
      if (response.ok) {
        await this.loadSchedules();
      } else {
        const err = await response.json();
        alert('操作失败: ' + (err.error || '未知错误'));
      }
    } catch (err) {
      console.error('Toggle schedule error:', err);
      alert('操作失败');
    }
  }

  async triggerScheduleNow(id) {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/schedules/${id}/trigger`, {
        method: 'POST'
      });
      if (response.ok) {
        await this.loadSchedules();
        alert('规则已触发');
      } else {
        const err = await response.json();
        alert('触发失败: ' + (err.error || '未知错误'));
      }
    } catch (err) {
      console.error('Trigger schedule error:', err);
      alert('触发失败');
    }
  }

  async deleteSchedule(id) {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/schedules/${id}`, {
        method: 'DELETE'
      });
      if (response.ok) {
        await this.loadSchedules();
      } else {
        const err = await response.json();
        alert('删除失败: ' + (err.error || '未知错误'));
      }
    } catch (err) {
      console.error('Delete schedule error:', err);
      alert('删除失败');
    }
  }

  openScheduleModal(schedule = null) {
    this.editingScheduleId = schedule ? schedule.id : null;
    this.modalTitle.textContent = schedule ? '编辑定时任务' : '新增定时任务';

    this.scheduleName.value = schedule?.name || '';
    this.scheduleTime.value = schedule?.triggerTime || '08:00';
    this.scheduleTimezone.value = schedule?.timezone || 'Asia/Shanghai';
    this.scheduleEnabled.checked = schedule?.enabled !== false;
    this.scheduleVolume.value = schedule ? Math.round(schedule.volume * 100) : 100;
    this.volumeLabel.textContent = this.scheduleVolume.value;

    this.populateChannelSelect();
    if (schedule?.channelId) {
      this.scheduleChannel.value = schedule.channelId;
    }

    const tr = schedule?.trackRange || { type: 'all' };
    this.scheduleTrackRangeType.value = tr.type;
    this.trackStartIndex.value = tr.startIndex ?? 0;
    this.trackEndIndex.value = tr.endIndex ?? 0;
    this.trackSpecificIndices.value = tr.indices?.join(', ') || '';
    this.updateTrackRangeVisibility();

    const weekdays = schedule?.weekdays || [0, 1, 2, 3, 4, 5, 6];
    document.querySelectorAll('.weekday-checkbox input').forEach(cb => {
      cb.checked = weekdays.includes(parseInt(cb.value));
    });

    this.scheduleModal.style.display = 'flex';
  }

  closeScheduleModal() {
    this.scheduleModal.style.display = 'none';
    this.editingScheduleId = null;
  }

  updateTrackRangeVisibility() {
    const type = this.scheduleTrackRangeType.value;
    this.trackRangeRow.style.display = type === 'range' ? 'flex' : 'none';
    this.trackSpecificRow.style.display = type === 'specific' ? 'block' : 'none';
  }

  collectScheduleFormData() {
    const weekdays = Array.from(document.querySelectorAll('.weekday-checkbox input:checked'))
      .map(cb => parseInt(cb.value));

    let trackRange;
    const type = this.scheduleTrackRangeType.value;
    switch (type) {
      case 'range':
        trackRange = {
          type: 'range',
          startIndex: parseInt(this.trackStartIndex.value) || 0,
          endIndex: parseInt(this.trackEndIndex.value) || 0
        };
        break;
      case 'specific':
        const indices = this.trackSpecificIndices.value
          .split(',')
          .map(s => parseInt(s.trim()))
          .filter(n => !isNaN(n));
        trackRange = { type: 'specific', indices };
        break;
      case 'shuffle':
        trackRange = { type: 'shuffle' };
        break;
      default:
        trackRange = { type: 'all' };
    }

    return {
      name: this.scheduleName.value.trim(),
      triggerTime: this.scheduleTime.value,
      timezone: this.scheduleTimezone.value,
      channelId: this.scheduleChannel.value,
      trackRange: trackRange,
      volume: parseInt(this.scheduleVolume.value) / 100,
      weekdays: weekdays,
      enabled: this.scheduleEnabled.checked
    };
  }

  async saveSchedule() {
    const data = this.collectScheduleFormData();

    if (!data.name) {
      alert('请输入规则名称');
      return;
    }
    if (!data.triggerTime) {
      alert('请选择触发时间');
      return;
    }
    if (!data.channelId) {
      alert('请选择目标频道');
      return;
    }

    try {
      let response;
      if (this.editingScheduleId) {
        response = await fetch(`${CONFIG.API_BASE}/api/schedules/${this.editingScheduleId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
      } else {
        response = await fetch(`${CONFIG.API_BASE}/api/schedules`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
      }

      if (response.ok) {
        this.closeScheduleModal();
        await this.loadSchedules();
      } else {
        const err = await response.json();
        const msg = Array.isArray(err.error) ? err.error.join('\n') : (err.error || '保存失败');
        alert('保存失败:\n' + msg);
      }
    } catch (err) {
      console.error('Save schedule error:', err);
      alert('保存失败');
    }
  }

  bindEvents() {
    this.playPauseBtn.addEventListener('click', () => {
      if (!this.currentChannel) return;
      this.togglePlayPause();
    });

    this.nextBtn.addEventListener('click', () => {
      if (!this.currentChannel) return;
      this.nextTrack();
    });

    this.prevBtn.addEventListener('click', () => {
      if (!this.currentChannel) return;
      this.prevTrack();
    });

    this.channelVolume.addEventListener('input', (e) => {
      if (!this.currentChannel) return;
      this.setVolume(parseInt(e.target.value));
    });

    this.addScheduleBtn.addEventListener('click', () => {
      this.openScheduleModal();
    });

    this.modalClose.addEventListener('click', () => this.closeScheduleModal());
    this.modalCancel.addEventListener('click', () => this.closeScheduleModal());
    this.modalSave.addEventListener('click', () => this.saveSchedule());

    this.scheduleTrackRangeType.addEventListener('change', () => this.updateTrackRangeVisibility());
    this.scheduleVolume.addEventListener('input', (e) => {
      this.volumeLabel.textContent = e.target.value;
    });

    this.scheduleModal.addEventListener('click', (e) => {
      if (e.target === this.scheduleModal) {
        this.closeScheduleModal();
      }
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new DJPanel();
});
