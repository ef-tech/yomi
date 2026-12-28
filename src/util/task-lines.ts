import { TASK_LINE_RE } from "../../public/task-list.js";

export function addTaskMarks(body: string, taskKey: string, firstLine: number): string {
  let line = firstLine;
  return body.replace(/[^\r\n]*(?:\r\n|\r|\n|$)/g, (text) =>
    text.replace(TASK_LINE_RE, `$&${taskKey}${line++} `),
  );
}

export function removeTaskMarks(text: string, taskKey: string): string {
  return text.replace(new RegExp(`${taskKey}\\d+ ?`, "g"), "");
}

export function setTaskLines(html: string, taskKey: string): string {
  const markedBox = new RegExp(`( type="checkbox")> (<p>)?${taskKey}(\\d+) `, "g");
  return removeTaskMarks(html.replace(markedBox, `$1 data-task-${taskKey}="$3"> $2`), taskKey);
}
