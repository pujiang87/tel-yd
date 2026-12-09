#!/usr/bin/env node
// 修改到店登记（tel-yd）的登录密码
//
// 用法（在应用目录下执行，或指定 DATA_DIRECTORY）：
//   node tools/set-password.js '新密码'
//   node tools/set-password.js '新密码' 用户名
//   DATA_DIRECTORY=/www/tel-yd/data node tools/set-password.js '新密码'
//
// 修改后需要重启服务：systemctl restart tel-yd
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setPassword } from '../auth.js';

const password = process.argv[2];
const user = process.argv[3] || process.env.AUTH_USER || 'admin';

if (!password || password.length < 6) {
  console.error('用法：node tools/set-password.js <至少6位的密码> [用户名]');
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = process.env.DATA_DIRECTORY
  ? path.resolve(process.env.DATA_DIRECTORY)
  : path.resolve(here, '..', 'data');

const record = await setPassword(dataDirectory, user, password);
console.log(`已更新 ${record.user} 的登录密码（写入 ${path.join(dataDirectory, 'auth.json')}）`);
console.log('记得重启服务：systemctl restart tel-yd');
