// 访问路书后端（与 Web、iOS 共用同一套 /api）
// wx.request 不支持 PATCH：用 POST + X-HTTP-Method-Override 代替（后端已兼容）

const debug = !!wx.getAccountInfoSync && wx.getAccountInfoSync().miniProgram.envVersion === 'develop';
const DEFAULT_SERVER = debug ? 'http://localhost:8787' : 'https://api.lushu.space';

function server() {
  if (!debug) return DEFAULT_SERVER;
  let s = (wx.getStorageSync('debugServerURL') || DEFAULT_SERVER).trim().replace(/\/+$/, '');
  if (s && !/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s;
}

function setServer(url) {
  if (debug) wx.setStorageSync('debugServerURL', url.trim());
}

const key = name => debug ? name + ':' + server() : name;
const token = () => wx.getStorageSync(key('token')) || '';
function setToken(t) {
  if (t) wx.setStorageSync(key('token'), t);
  else wx.removeStorageSync(key('token'));
}

function request(path, opts = {}) {
  const method = (opts.method || (opts.body ? 'POST' : 'GET')).toUpperCase();
  const header = { 'Content-Type': 'application/json' };
  const t = token();
  if (t) header.Authorization = 'Bearer ' + t;
  let realMethod = method;
  if (method === 'PATCH') {
    realMethod = 'POST';
    header['X-HTTP-Method-Override'] = 'PATCH';
  }
  return new Promise((resolve, reject) => {
    const stream = opts.progress && wx.canIUse && wx.canIUse('request.object.enableChunked');
    let buffer='', partial='', result;
    if (stream) header.Accept='application/x-ndjson';
    const task=wx.request({
      enableChunked: !!stream,
      url: server() + '/api' + path,
      method: realMethod,
      header,
      data: opts.body || (realMethod === 'POST' ? {} : undefined),
      timeout: 90000,
      success(res) {
        if (t !== token()) return reject(new Error('账号已切换，请刷新'));
        if (res.statusCode === 401 && t && !path.startsWith("/auth/password/")) {
          setToken('');
          const app = getApp();
          app.clearSession();
          if (path !== '/account') wx.reLaunch({ url: '/pages/today/today' });
          return reject(Object.assign(new Error('登录已失效，请重新登录'), { expired: true }));
        } else if (res.statusCode >= 400) {
          const msg = res.data && res.data.error;
          reject(new Error(msg || `请求失败（${res.statusCode}）`));
        } else if (stream) {
          if (result) resolve(result);
          else if (res.data && res.data.reply) resolve(res.data);
          else reject(new Error('对话中断，请刷新核对执行结果'));
        } else resolve(res.data);
      },
      fail(err) {
        reject(new Error(`连不上服务器（${server()}）：${err.errMsg || '网络错误'}`));
      },
    });
    if (stream && task.onChunkReceived) task.onChunkReceived(({data})=>{
      if (t!==token()) return;
      for (const byte of new Uint8Array(data)) buffer+=String.fromCharCode(byte);
      const lines=buffer.split('\n');
      buffer=lines.pop();
      for (const line of lines) {
        let event;
        try { event=JSON.parse(line); } catch { reject(new Error('读取回复失败')); return; }
        if (event.type==='done') result=event;
        if (event.type==='error') reject(new Error(event.error));
        if (event.type==='status') { partial=''; opts.progress(event.text); }
        if (event.type==='delta') opts.progress(partial+=event.text);
      }
    });
  });
}

// 首次由服务端分配随机访客标识，保留原来设备的访客数据。
async function openGuest() {
  const storage = key('deviceId');
  const r = await request('/auth/anonymous', { body: { deviceId: wx.getStorageSync(storage) || '' } });
  wx.setStorageSync(storage, r.deviceId);
  setToken(r.token);
}

module.exports = { request, server, setServer, token, setToken, openGuest, DEFAULT_SERVER, debug };
