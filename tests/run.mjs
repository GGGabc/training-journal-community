import {spawnSync} from 'node:child_process';
import {mkdirSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const resultDir=join(root,'tests','.results');
const python=process.env.PYTHON || 'python';
const node=process.execPath;
const py=file=>[python,'-B','-X','utf8',file,'-v'];
const js=dir=>[node,'--test','--test-reporter=spec',
  ...readdirSync(join(root,dir)).filter(file=>file.endsWith('.test.mjs')).sort().map(file=>join(dir,file))];
const jobs={
  unit:[
    ['前端逻辑',js('tests')],
    ['服务端校验',py('tests/test_service.py')],
    ['合并与发布限制',py('tests/test_promotion.py')]
  ],
  integration:[
    ['账号与备份',py('server/test_accounts.py')],
    ['多设备同步与旧版兼容',[node,'--experimental-vm-modules','server/test_sync.mjs',python]]
  ],
  smoke:[
    ['手机关键流程',[node,'tests/smoke/run.mjs']],
    ['待发布文件和匿名入口本机检查',[...py('tests/smoke/live.py'),'--local']]
  ],
  upgrade:[
    ['v1.1.0 联网升级与断网重开',[node,'tests/smoke/upgrade.cjs','v1.1.0']],
    ['v1.2.0 携带离线待同步组升级',[node,'tests/smoke/upgrade.cjs','v1.2.0']]
  ],
  android:[['安卓安装包与原生逻辑',py('tests/android/test_android.py')]],
  edge:[
    ['导入错记、校验和扩展格式',js('tests/edge')],
    ['前后端数据兼容',py('tests/edge/test_contract.py')],
    ['离线重连交互',[node,'tests/smoke/run.mjs','interaction']]
  ],
  live:[['线上匿名只读',py('tests/smoke/live.py')]],
  deployed:[['隔离启动最新稳定版本并核对标签文件',[...py('tests/smoke/live.py'),'--deployed']]]
};
const core=['unit','integration','smoke','android','upgrade'];
const mode=process.argv[2]||'all';
const groups=mode==='all'?[...core,'edge']:mode==='core'?core:[mode];
if(!groups.every(g=>Object.hasOwn(jobs,g))||process.argv.length>3){
  console.error('node tests/run.mjs [all|core|unit|integration|smoke|android|upgrade|edge|live|deployed]');
  process.exit(2);
}
mkdirSync(resultDir,{recursive:true});
const lines=['# 训练手记测试结果','',`执行时间 ${new Date().toISOString()} · ${mode} · Node ${process.version}`,''];
let failures=0;
for(const group of groups){
  for(const [label,[cmd,...args]] of jobs[group]){
    console.log(`\n▶ ${label}`);
    const start=Date.now();
    const result=spawnSync(cmd,args,{cwd:root,windowsHide:true,encoding:'utf8',timeout:240000,
      env:{...process.env,NO_COLOR:'1',PYTHONUTF8:'1'},maxBuffer:4*1024*1024});
    const text=[result.stdout,result.stderr,result.error?.message].filter(Boolean).join('\n').trim();
    const skipped=/skipped=[1-9]|skipped [1-9]|todo [1-9]|cancelled [1-9]/i.test(text);
    if((cmd===node && args.includes('--test') && !/tests [1-9]\d*\b/.test(text)) ||
       (cmd===python && !/Ran [1-9]\d* tests? in /.test(text))){
      console.error('未找到测试用例');
      result.status=1;
    }
    const passed=result.status===0 && !skipped && !result.error;
    const status=passed?'通过':skipped?'有跳过，未完全通过':'未通过';
    const seconds=((Date.now()-start)/1000).toFixed(1);
    if(!passed) failures++;
    console.log(text);
    console.log(`■ ${status} · ${seconds} 秒`);
    lines.push(`## ${label} · ${status} · ${seconds} 秒`,'','```text',text,'```','');
  }
}
const report=join(resultDir,mode+'.md');
writeFileSync(report,lines.join('\n'));
console.log(`\n${failures?'有 '+failures+' 个测试批次未通过':'本次所选批次全部通过'}。报告见 ${report}`);
if(failures)process.exitCode=1;
