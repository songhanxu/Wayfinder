Page({
  sim(e) { wx.navigateTo({ url: `/pages/simulator/simulator?kind=${e.currentTarget.dataset.kind}` }); },
  coach() { wx.navigateTo({ url: '/pages/coach/coach' }); },
});
