/** WHAT THE REPORT'S SIM WORKER IS GIVEN (unit 4.9): the decklist text, the Commander box and the static base URL the analysis used, kept beside its result (a WeakMap on the response, as `analysis-lookup.ts` keeps the lookup). The report holds no DeckCards after `analyzeDecklist`
 *  (`analyzeResolvedDeck` builds them inside and returns the report), so the Worker resolves the deck itself, through `resolveSimDeck`, the function the precon build calls. Loaded only behind `reportSimOn()`. */
export interface ReportSimInput { decklist: string; commanders: string | undefined; base: string }

const inputs = new WeakMap<object, ReportSimInput>();
export const rememberSimInput = (response: object, input: ReportSimInput): void => { inputs.set(response, input); };
export const simInputOf = (response: object): ReportSimInput | null => inputs.get(response) ?? null;
