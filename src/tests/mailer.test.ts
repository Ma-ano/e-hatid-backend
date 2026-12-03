import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:net';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const execute=promisify(execFile);
test('application SMTP delivery reports acceptance and rejection accurately on loopback', async () => {
  for (const reject of [false,true]) {
    let received='';
    const server=createServer(socket=>{
      socket.write('220 local-test ESMTP\r\n');
      let buffer='',data=false;
      socket.on('data',chunk=>{
        buffer+=chunk.toString();
        while(buffer.includes('\r\n')) {
          const end=buffer.indexOf('\r\n'), line=buffer.slice(0,end);
          buffer=buffer.slice(end+2);
          if(data) {
            if(line==='.') {data=false;socket.write('250 queued\r\n');}
            else received+=line+'\n';
          } else if(/^EHLO|^HELO/.test(line)) socket.write('250 local-test\r\n');
          else if(/^RCPT/.test(line) && reject) socket.write('550 rejected for test\r\n');
          else if(line==='DATA') {data=true;socket.write('354 send message\r\n');}
          else if(line==='QUIT') socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();
    assert.ok(address && typeof address !== 'string');
    try {
      const moduleUrl=new URL('../services/mailer.js',import.meta.url).href;
      const code=`const {sendMail}=await import(${JSON.stringify(moduleUrl)}); const result=await sendMail({to:'recipient@example.test',subject:'Local verification',text:'SMTP fixture'}); console.log('RESULT:'+JSON.stringify(result));`;
      const result=await execute(process.execPath,['--input-type=module','-e',code],{
        cwd:fileURLToPath(new URL('../../',import.meta.url)),
        env:{...process.env,NODE_ENV:'test',MONGODB_URI:'mongodb://127.0.0.1:27017',MONGODB_DATABASE:'rider_app_test',SMTP_HOST:'127.0.0.1',SMTP_PORT:String(address.port),SMTP_USER:'',SMTP_PASS:'',SMTP_FROM:'sender@example.test'},
        timeout:20000,
      });
      assert.match(result.stdout,reject ? /RESULT:.*"delivered":false/ : /RESULT:.*"delivered":true/);
      if(!reject) assert.match(received,/SMTP fixture/);
    } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
  }
});
