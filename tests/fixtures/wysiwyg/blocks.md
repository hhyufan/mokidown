# 传感器标定记录

## 标定公式

用 $E = mc^2$ 校对行内排版。下式首尾的数学斜体字母各占两个 UTF-16 单元。

$$
𝛼 + β = 𝑘
$$

复核完成后再采集。

## 数据校验

```javascript title="sensor.js" {1,3}
const label = "采集完成";
const limit = 2 ** 10;
console.log(label, limit);
```

## 记录流转

```mermaid title="标定流程"
flowchart LR
  A[采集] --> B{校验}
  B -->|通过| C[保存]
  B -->|未通过| A
```

已归档。
