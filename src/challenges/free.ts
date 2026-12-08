import type { TreeSpec } from '../engine/fs'
import type { SystemSpec } from './types'
import { ETC_BASE, VARLOG_BASE } from './fixtures'
import { exe } from '../engine/fs'

/** 自由练习模式的初始家目录 */
export const freeHome: TreeSpec = {
  documents: {
    'plan.txt': '2027 年计划：\n1. 熟练掌握 Linux 命令\n2. 学会写 Shell 脚本\n3. 搭一个自己的服务器\n',
    'resume.md': '# 简历\n\n- 熟悉 Linux 常用命令\n',
  },
  downloads: { 'photo1.jpg': 'JPG', 'photo2.jpg': 'JPG', 'installer.sh': exe('#!/bin/bash\necho install\n'), 'data.csv': 'id,name\n1,alice\n2,bob\n3,carol\n' },
  projects: {
    'my-app': {
      'README.md': '# my-app\n\n一个用来练习 Linux 命令的小项目。\n',
      src: { 'main.js': "console.log('hello')\n", 'utils.js': 'export const add = (a, b) => a + b\n' },
      logs: { 'app.log': '09:00 INFO start\n09:01 ERROR db timeout\n09:02 INFO retry ok\n09:05 WARN slow\n09:07 ERROR disk full\n' },
    },
  },
  'notes.txt': '记得每天练习 Linux 命令！\n输入 help 查看所有支持的命令。\n',
}

export const freeExtra: { [abs: string]: TreeSpec } = { '/etc': ETC_BASE, '/var/log': VARLOG_BASE }

export const freeSystem: SystemSpec = {
  procs: [
    { pid: 1022, user: 'root', cmd: 'nginx: master process /usr/sbin/nginx', cpu: 0.1, mem: 0.4, ports: [80, 443], service: 'nginx' },
    { pid: 1023, user: 'www-data', cmd: 'nginx: worker process', cpu: 0.3, mem: 0.6, service: 'nginx' },
    { pid: 1101, user: 'mysql', cmd: '/usr/sbin/mysqld', cpu: 1.2, mem: 8.5, ports: [3306], service: 'mysql' },
  ],
  services: [
    { name: 'nginx', active: true, enabled: true, description: 'A high performance web server and a reverse proxy server' },
    { name: 'mysql', active: true, enabled: true, description: 'MySQL Community Server' },
  ],
}
