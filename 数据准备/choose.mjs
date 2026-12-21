// Windows 文件选择器。只传文件路径，授权信息不写入命令行。
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const pick=String.raw`[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$f=[System.Windows.Forms.OpenFileDialog]::new()
$f.Title='选择已核实的读取配置 JSON'
$f.Filter='配置文件 (*.json)|*.json'
if($f.ShowDialog() -ne 'OK'){exit 2}
$d=[System.Windows.Forms.FolderBrowserDialog]::new()
$d.Description='选择企业内部的受限输出目录'
if($d.ShowDialog() -ne 'OK'){exit 2}
Write-Output $f.FileName
Write-Output $d.SelectedPath
`;
if(process.platform!=='win32'){console.log('请通过 collect.mjs 运行。');process.exit(1)}
const dialog=spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-STA','-Command',pick],{encoding:'utf8',windowsHide:true,env:{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,USERPROFILE:process.env.USERPROFILE,APPDATA:process.env.APPDATA,LOCALAPPDATA:process.env.LOCALAPPDATA,Path:process.env.Path}});
if(dialog.status===2){console.log('已取消。');process.exit(0)}
const args=dialog.stdout?.trim().split(/\r?\n/)||[];
if(dialog.status!==0||args.length!==2){console.log('无法打开文件选择器，请按说明运行 collect.mjs。');process.exit(1)}
const result=spawnSync(process.execPath,[fileURLToPath(new URL('./collect.mjs',import.meta.url)),...args],{stdio:'inherit',windowsHide:true});
process.exitCode=Number.isInteger(result.status)?result.status:1;
