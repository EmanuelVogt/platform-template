import legacy from "./legacy-counter.cjs"

export function Counter() {
  const [count, setCount] = legacy.useCounter()
  return <button onClick={() => setCount(count + 1)}>count:{count}</button>
}
