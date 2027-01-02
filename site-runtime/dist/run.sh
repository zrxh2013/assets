#!/bin/sh
# 扩大 libuv 线程池：轮询 DNS 与静态文件读取互不挤占
export UV_THREADPOOL_SIZE=16
exec node server.js
