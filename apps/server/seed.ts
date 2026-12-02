import { newBoard, newItem, uid, type Item } from "../../packages/shared/model";
import { defaultChart } from "../../packages/shared/chart";
export function seed(demo: boolean) {
  const b = newBoard(demo ? "Workbench" : "Main");
  if (!demo) return b;
  b.camera = { cx: 545, cy: 305, vw: 1260, vh: 750 };
  const note: Item = {
    ...newItem("note", 24, 14),
    type: "note",
    w: 314,
    h: 215,
    text: "Field notes\n\nBring the sensor rig online. Check the enclosure airflow before the next long run.",
    fontSize: 20,
  };
  const todo: Item = {
    ...newItem("todo", 24, 250),
    type: "todo",
    w: 314,
    h: 225,
    title: "Bench checklist",
    todos: [
      "Flash the boot drive",
      "Wire the temperature sensor",
      "Log the first readings",
      "Mount the display",
    ].map((text, i) => ({ id: uid(), text, done: i === 0 })),
  };
  const image: Item = {
    ...note,
    id: uid(),
    type: "image",
    x: 359,
    y: 14,
    w: 388,
    h: 259,
    color: 1,
    assetId: "workbenchdemo",
    naturalW: 1050,
    naturalH: 700,
  };
  const line: Item = {
    ...newItem("chart", 359, 295),
    type: "chart",
    w: 388,
    h: 219,
    config: {
      ...defaultChart("line"),
      title: "Temperature study",
      unit: "°C",
      series: [
        {
          label: "Bench sample",
          color: 1,
          source: {
            kind: "manual",
            points: [38, 40, 39, 43, 41, 45, 42, 41, 44, 46, 44, 47].map(
              (y, i) => ({
                x: new Date(Date.now() - (11 - i) * 60000).toISOString(),
                y,
              }),
            ),
          },
        },
        {
          label: "Pi sensor",
          color: 5,
          source: { kind: "builtin", key: "pi.cpu_temp" },
        },
      ],
    },
  };
  const gauge: Item = {
    ...newItem("chart", 768, 14),
    type: "chart",
    w: 285,
    h: 259,
    color: 5,
    config: {
      ...defaultChart("gauge"),
      title: "Memory usage",
      unit: "%",
      yMin: 0,
      yMax: 100,
      series: [
        {
          label: "Memory",
          color: 5,
          source: { kind: "builtin", key: "pi.mem_used" },
        },
      ],
    },
  };
  const clock: Item = {
    ...newItem("clock", 768, 295),
    type: "clock",
    w: 285,
    h: 150,
    tz: null,
    hour12: false,
    seconds: false,
    style: "digital",
    label: "Local time",
  };
  b.items = [note, todo, image, line, gauge, clock];
  b.strokes = [
    {
      id: uid(),
      c: 4,
      w: 3,
      t: Date.now(),
      p: [
        95, 506, 115, 501, 145, 499, 162, 496, 178, 493, 169, 491, 172, 495,
        169, 503,
      ],
    },
  ];
  return b;
}
