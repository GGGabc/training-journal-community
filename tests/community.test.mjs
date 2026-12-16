import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('社区版网页和 Android 使用示例服务器，包名与下载样本隔离配置一致', () => {
  const manifest = source('android-app/src/main/AndroidManifest.xml');
  const activity = source('android-app/src/main/java/org/example/trainingjournal/MainActivity.java');
  const host = source('dist/store.js').match(/const DEFAULT_SERVER\s*=\s*['"]([^'"]+)['"]/)[1];
  const home = activity.match(/String DEFAULT_HOME\s*=\s*"([^"]+)"/)[1];
  assert.equal(host, 'https://fitness.example.org');
  assert.equal(home, new URL('/fitness/', host).href);
  assert.match(manifest, /package="org\.example\.trainingjournal"/);
  assert.ok(activity.includes('package org.example.trainingjournal;'));
});
