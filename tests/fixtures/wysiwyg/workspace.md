# 夜间观测站

录入值为 21.5 摄氏度。

## 校准

测量误差为 $x - x_0$。

```javascript title="offset.js" {1}
const offset = 0.3;
```

## 值班记录

```mermaid title="记录流程"
flowchart LR
  A[读数] --> B[校准] --> C[归档]
```

等待交班。
