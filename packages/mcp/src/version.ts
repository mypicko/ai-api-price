/** 发布新版时，和 package.json、server.json 的版本号一起改（测试会核对） */
export const SERVER_VERSION = "0.1.3";

/** 请求价格数据时带的标识，用来在服务器日志里认出 MCP 访问；只含包名和版本，不含用户信息 */
export const USER_AGENT = `ai-api-price-mcp/${SERVER_VERSION}`;
