/**
 * browser_path.js —— 给 tools/ 下的 Playwright 脚本找一个本机 Chromium 内核浏览器。
 *
 * 优先级：环境变量 BROWSER_EXE → Chrome → Edge。都找不到就直接报错退出，
 * 免得 Playwright 抛一长串看不懂的启动失败。
 */
const fs = require('fs');

const CANDIDATES = [
  process.env.BROWSER_EXE,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

const found = CANDIDATES.filter(Boolean).find(function (p) { return fs.existsSync(p); });
if (!found) {
  console.error('找不到 Chrome / Edge：请安装其一，或设置环境变量 BROWSER_EXE 指向浏览器 exe');
  process.exit(1);
}
module.exports = found;
