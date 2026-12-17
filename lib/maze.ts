/**
 * Maze generation for Maze Rush.
 *
 * Uses recursive backtracker (DFS) to generate a perfect maze — every cell is
 * reachable from every other cell, which guarantees every start connects to the
 * treasure. Alternate paths are then carved by removing a few extra walls to
 * create loops and shortcuts.
 *
 * Cell wall bitmask: 1=N, 2=S, 4=E, 8=W
 */

export type Direction = 'n' | 's' | 'e' | 'w'

const WALL_BITS: Record<Direction, number> = { n: 1, s: 2, e: 4, w: 8 }
const OPPOSITE: Record<Direction, Direction> = {
  n: 's',
  s: 'n',
  e: 'w',
  w: 'e',
}

const DX: Record<Direction, number> = { n: 0, s: 0, e: 1, w: -1 }
const DY: Record<Direction, number> = { n: -1, s: 1, e: 0, w: 0 }

export interface Maze {
  width: number
  height: number
  // cells[y][x] = wall bitmask
  cells: number[][]
  starts: { x: number; y: number }[]
  treasure: { x: number; y: number }
}

export interface MazeGenOptions {
  width: number
  height: number
  playerCount: number
  seed?: number
}

/** Simple seeded RNG. */
function createRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return (s >>> 8) / 0xffffff
  }
}

/** Remove the wall between two adjacent cells. */
function removeWall(cells: number[][], cx: number, cy: number, nx: number, ny: number, dir: Direction) {
  const bit = WALL_BITS[dir]
  cells[cy][cx] &= ~bit
  cells[ny][nx] &= ~WALL_BITS[OPPOSITE[dir]]
}

/** Get unvisited neighbors of a cell. */
function unvisitedNeighbors(
  cells: number[][],
  visited: boolean[][],
  cx: number,
  cy: number,
  rng: () => number
): { x: number; y: number; dir: Direction }[] {
  const h = cells.length
  const w = cells[0].length
  const dirs: Direction[] = ['n', 's', 'e', 'w']
  const result: { x: number; y: number; dir: Direction }[] = []
  for (const dir of dirs) {
    const nx = cx + DX[dir]
    const ny = cy + DY[dir]
    if (nx >= 0 && nx < w && ny >= 0 && ny < h && !visited[ny][nx]) {
      result.push({ x: nx, y: ny, dir })
    }
  }
  // Shuffle for randomness
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

/** BFS shortest path length (in steps) from start to goal through open passages. */
export function bfsPathLength(
  cells: number[][],
  start: { x: number; y: number },
  goal: { x: number; y: number }
): number | null {
  const h = cells.length
  const w = cells[0].length
  const visited = Array(h)
    .fill(null)
    .map(() => Array(w).fill(false))
  const queue: { x: number; y: number; dist: number }[] = [{ x: start.x, y: start.y, dist: 0 }]
  visited[start.y][start.x] = true

  while (queue.length > 0) {
    const { x, y, dist } = queue.shift()!
    if (x === goal.x && y === goal.y) return dist

    const dirs: Direction[] = ['n', 's', 'e', 'w']
    for (const dir of dirs) {
      if (cells[y][x] & WALL_BITS[dir]) continue // wall blocks this direction
      const nx = x + DX[dir]
      const ny = y + DY[dir]
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && !visited[ny][nx]) {
        visited[ny][nx] = true
        queue.push({ x: nx, y: ny, dist: dist + 1 })
      }
    }
  }
  return null // unreachable
}

/** Generate a maze with player starts around the outside and treasure at center. */
export function generateMaze(opts: MazeGenOptions): Maze {
  const { width, height, playerCount, seed } = opts
  const rng = createRng(seed ?? Date.now())

  const cells = Array(height)
    .fill(null)
    .map(() => Array(width).fill(15)) // all walls up initially
  const visited = Array(height)
    .fill(null)
    .map(() => Array(width).fill(false))

  // Recursive backtracker (iterative with explicit stack)
  let cx = Math.floor(rng() * width)
  let cy = Math.floor(rng() * height)
  visited[cy][cx] = true
  const stack: { x: number; y: number }[] = [{ x: cx, y: cy }]

  while (stack.length > 0) {
    const neighbors = unvisitedNeighbors(cells, visited, cx, cy, rng)
    if (neighbors.length > 0) {
      const { x: nx, y: ny, dir } = neighbors[0]
      removeWall(cells, cx, cy, nx, ny, dir)
      stack.push({ x: cx, y: cy })
      cx = nx
      cy = ny
      visited[cy][cx] = true
    } else {
      const back = stack.pop()
      if (!back) break
      cx = back.x
      cy = back.y
    }
  }

  // Carve alternate paths: remove a small number of random walls to create loops
  const alternatePathCount = Math.floor((width * height) / 40) // ~2.5% of cells
  for (let i = 0; i < alternatePathCount; i++) {
    const x = Math.floor(rng() * width)
    const y = Math.floor(rng() * height)
    const dirs: Direction[] = ['n', 's', 'e', 'w']
    const dir = dirs[Math.floor(rng() * dirs.length)]
    const nx = x + DX[dir]
    const ny = y + DY[dir]
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
      removeWall(cells, x, y, nx, ny, dir)
    }
  }

  // Treasure at the center cell
  const treasure = { x: Math.floor(width / 2), y: Math.floor(height / 2) }

  // Player starts around the outside edge, spaced apart, avoiding corners
  const perimeter: { x: number; y: number }[] = []
  for (let x = 1; x < width - 1; x++) {
    perimeter.push({ x, y: 0 }) // top edge
    perimeter.push({ x, y: height - 1 }) // bottom edge
  }
  for (let y = 1; y < height - 1; y++) {
    perimeter.push({ x: 0, y }) // left edge
    perimeter.push({ x: width - 1, y }) // right edge
  }

  // Shuffle and pick playerCount starts
  for (let i = perimeter.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[perimeter[i], perimeter[j]] = [perimeter[j], perimeter[i]]
  }
  const starts = perimeter.slice(0, playerCount)

  return { width, height, cells, starts, treasure }
}

/** Validate that every start connects to the treasure and routes are fair. */
export function validateMaze(maze: Maze, maxFairnessRatio = 1.5): boolean {
  const { starts, treasure, cells } = maze
  const lengths: number[] = []

  for (const start of starts) {
    const len = bfsPathLength(cells, start, treasure)
    if (len === null) return false // unreachable
    lengths.push(len)
  }

  if (lengths.length === 0) return false

  const min = Math.min(...lengths)
  const max = Math.max(...lengths)
  if (min === 0) return false

  return max / min <= maxFairnessRatio
}

/** Generate a maze, retrying until it passes fairness validation. */
export function generateFairMaze(opts: MazeGenOptions, maxAttempts = 20): Maze {
  let attempt = 0
  while (attempt < maxAttempts) {
    const maze = generateMaze(opts)
    if (validateMaze(maze)) return maze
    attempt++
  }
  // Fallback: return last generated maze even if not perfectly fair
  return generateMaze(opts)
}
