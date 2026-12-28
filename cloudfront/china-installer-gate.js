// ABOUTME: CloudFront Function（viewer-request，cloudfront-js-2.0）：中国大陆 IP 不能新下载海外版安装包，浏览器会被带到官网下载页。
// ABOUTME: 已安装的海外版仍可更新：更新元数据不拦，electron-updater 下载更新包时的 User-Agent 固定是 electron-builder。

// 国内包、DeepSeek 版、UOS 商店用的包和内部测试轨道不受影响。
var ALLOWED_PREFIXES = ['/floatboat-cn/', '/deepseek-agent/', '/uos/', '/internal/'];
var INSTALLER = /\.(exe|dmg|zip|deb|appimage)$/i;

function handler(event) {
  var request = event.request;
  var headers = request.headers;
  // 没有带上国家信息时放行：配置出错不能影响海外用户下载。港澳台是单独的国家码，不受影响。
  var country = headers['cloudfront-viewer-country'];
  if (!country || country.value !== 'CN') return request;

  var uri = request.uri;
  try {
    uri = decodeURIComponent(uri);
  } catch (e) {
    // 编码不合法的路径按原样判断。
  }
  if (!INSTALLER.test(uri)) return request;
  for (var i = 0; i < ALLOWED_PREFIXES.length; i++) {
    if (uri.indexOf(ALLOWED_PREFIXES[i]) === 0) return request;
  }

  var agent = headers['user-agent'] ? headers['user-agent'].value : '';
  if (agent === 'electron-builder') return request;

  // 只有浏览器才跳转：引导安装器会把跳转后的网页当成安装包保存。
  if (agent.indexOf('Mozilla/') === 0) {
    return {
      statusCode: 302,
      statusDescription: 'Found',
      headers: {
        location: { value: 'https://floatboat.ai/download' },
        'cache-control': { value: 'no-store' },
      },
    };
  }
  return {
    statusCode: 403,
    statusDescription: 'Forbidden',
    headers: { 'cache-control': { value: 'no-store' } },
  };
}
