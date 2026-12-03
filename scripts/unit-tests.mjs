import {readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
const files=(await readdir('dist/tests')).filter(name=>name.endsWith('.test.js')).map(name=>`dist/tests/${name}`);
const child=spawn(process.execPath,['--test',...files],{stdio:'inherit',env:{...process.env,NODE_ENV:'test'}});
child.once('error',error=>{console.error(error.message);process.exitCode=1});
child.once('exit',code=>{process.exitCode=code ?? 1});
