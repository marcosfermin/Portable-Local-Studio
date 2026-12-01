// With Web turned on, chat searches for every message except ones that clearly can't
// use outside information. Small local models are unreliable at making this call
// themselves (they often answer "no search needed" for questions about current facts),
// so it is decided here with simple rules instead.
"use strict";

const SMALL_TALK = /^(hi|hey|hello|yo|hiya|howdy|thanks|thank you|thx|ty|ok|okay|k|cool|great|nice|awesome|perfect|got it|sounds good|bye|goodbye|see you|good (morning|afternoon|evening|night))\b[\s!.,:;)(-]*(there|so much|a lot|again|everyone|all)?[\s!.,:;)(-]*$/i;
const ARITHMETIC = /^\s*(what('?s| is)|calculate|compute|solve)?\s*[-+*/x×÷^%().\d\s=,]+\??\s*$/i;
const ABOUT_THE_CHAT = /^(please\s+)?(rewrite|rephrase|reword|translate|summari[sz]e|shorten|condense|expand|format|reformat|simplify|proofread|fix|continue|elaborate on)\b[\s\S]*\b(that|this|it|above|previous|your (last |previous )?(answer|reply|response|message)|the (text|answer|list|code) above)\b/i;
const CONTINUE = /^(continue|go on|keep going|more|and\?|then\?)[\s.!?]*$/i;

function skipsWebSearch(message) {
  const text = String(message || "").trim();
  if (!text) return true;
  return SMALL_TALK.test(text) || ARITHMETIC.test(text) || ABOUT_THE_CHAT.test(text) || CONTINUE.test(text);
}

module.exports = { skipsWebSearch };
