import { findPartialBudgetCombinations } from './shopCart';

export interface CartRequest {
  id: number;
  args: Parameters<typeof findPartialBudgetCombinations>;
}

export interface CartReply {
  id: number;
  results: ReturnType<typeof findPartialBudgetCombinations>;
}

self.onmessage = ({ data }: MessageEvent<CartRequest>) => {
  self.postMessage({ id: data.id, results: findPartialBudgetCombinations(...data.args) } satisfies CartReply);
};
