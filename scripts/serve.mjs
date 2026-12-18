import {spawn} from 'node:child_process';
import {firstSite} from './preview-fixture.mjs';

if (!process.argv.includes('--no-open') && !process.env.CI) {
  const command=process.platform==='win32' ? 'explorer.exe' : process.platform==='darwin' ? 'open' : 'xdg-open';
  const browser=spawn(command,[firstSite],{stdio:'ignore',windowsHide:true});
  browser.on('error',()=>console.warn('Open the local URL above in your browser.'));
  browser.unref();
}
