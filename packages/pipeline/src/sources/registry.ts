import { api59Source } from "./59api";
import { api88Source } from "./88api";
import { apiNebulaSource } from "./apinebula";
import { aicodewithSource } from "./aicodewith";
import { airouteSource } from "./airoute";
import { aliyunCnSource, aliyunSource } from "./aliyun";
import { chipperaiSource } from "./chipperai";
import { zhizengzengSource } from "./zhizengzeng";
import { deepinfraSource } from "./deepinfra";
import { deepseekSource } from "./deepseek";
import { foytonSource } from "./foyton";
import { hunyuanSource } from "./hunyuan";
import { kuaiPaoSource } from "./kuaipao";
import { litellmSource } from "./litellm";
import { modelsLabSource } from "./modelslab";
import { litellmResellersSource } from "./litellm-resellers";
import { manualCnSource, manualSource } from "./manual";
import { minimaxCnSource } from "./minimax-cn";
import { modelsdevCnSource, modelsdevSiliconflowCnSource } from "./modelsdev";
import { moonshotCnSource, moonshotSource } from "./moonshot";
import { novitaSource } from "./novita";
import { openrouterSource } from "./openrouter";
import { openrouterEndpointsSource } from "./openrouter-endpoints";
import { qingyuntopSource } from "./qingyuntop";
import { qianfanSource } from "./qianfan";
import { siliconflowSource } from "./siliconflow";
import { siliconflowCnSource } from "./siliconflow-cn";
import { shinLinkAISource } from "./shinlinkai";
import { stepfunCnSource } from "./stepfun-cn";
import type { Source } from "./types";
import { volcengineSource } from "./volcengine";
import { zhipuSource } from "./zhipu";

/**
 * 全部数据源。
 * 顺序无关（并发执行），但优先级见 steps/normalize 的 SOURCE_PRIORITY */
export const ALL_SOURCES: readonly Source[] = [
  litellmSource,
  litellmResellersSource,
  openrouterSource,
  openrouterEndpointsSource,
  chipperaiSource,
  zhizengzengSource,
  api59Source,
  apiNebulaSource,
  kuaiPaoSource,
  modelsLabSource,
  shinLinkAISource,
  deepinfraSource,
  novitaSource,
  api88Source,
  aicodewithSource,
  foytonSource,
  airouteSource,
  qingyuntopSource,
  deepseekSource,
  aliyunSource,
  aliyunCnSource,
  qianfanSource,
  hunyuanSource,
  zhipuSource,
  moonshotSource,
  moonshotCnSource,
  minimaxCnSource,
  stepfunCnSource,
  volcengineSource,
  siliconflowSource,
  siliconflowCnSource,
  modelsdevCnSource,
  modelsdevSiliconflowCnSource,
  manualSource,
  manualCnSource,
];

export function selectSources(enabled: readonly string[] | null): readonly Source[] {
  if (!enabled || enabled.length === 0) return ALL_SOURCES;
  return ALL_SOURCES.filter((source) => enabled.includes(source.id));
}
