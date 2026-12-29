/**
 * An answer from the internet without the `null`s in its lists, however deep they lie. It is changed in
 * place. Done once where something comes in, nobody who reads such a list has to look out for them.
 */
export function closeGaps<T>(answer: T): T {
  if (!answer || typeof answer !== "object") return answer;
  if (Array.isArray(answer) && answer.includes(null))
    answer.splice(0, answer.length, ...answer.filter((one) => one !== null));
  for (const inner of Object.values(answer)) closeGaps(inner);
  return answer;
}
