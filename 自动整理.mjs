// 本机助手入口，标准输出为 JSON，不需要安装 npm 依赖。
import {main} from './工作台/agent.mjs';
await main(process.argv.slice(2));
