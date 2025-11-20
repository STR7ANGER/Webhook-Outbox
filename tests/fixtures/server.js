"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.stopTestServer = exports.startTestServer = void 0;
const http_1 = __importDefault(require("http"));
const app_1 = require("../../src/app");
const startTestServer = async () => {
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => {
        server.listen(0, resolve);
    });
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    return { app, server, baseUrl };
};
exports.startTestServer = startTestServer;
const stopTestServer = async (server) => {
    await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });
};
exports.stopTestServer = stopTestServer;
