// 开屏：至少播完一遍动画；数据没加载好时保持显示，终点缓慢呼吸
const MIN_MS = 1150;

Component({
  properties: { ready: { type: Boolean, value: false, observer: 'tryHide' } },
  data: { visible: true, leaving: false, waiting: false },
  lifetimes: {
    attached() {
      this.played = false;
      this.timer = setTimeout(() => {
        this.played = true;
        if (!this.data.ready) this.setData({ waiting: true });
        this.tryHide();
      }, MIN_MS);
    },
    detached() {
      clearTimeout(this.timer);
      clearTimeout(this.leaveTimer);
    },
  },
  methods: {
    noop() {},
    tryHide() {
      if (!this.played || !this.data.ready || this.data.leaving) return;
      this.setData({ leaving: true });
      this.leaveTimer = setTimeout(() => {
        this.setData({ visible: false });
        this.triggerEvent('done');
      }, 350);
    },
  },
});
