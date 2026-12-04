import { ConsigneeSalesPoint } from "@/lib/api/sales-by-consignee";
import { calculateDistance } from "@/lib/utils/distance";

export interface Cluster {
  id: string;
  center: { lat: number; lng: number };
  hubName: string;
  totalQty: number;
  avgMonthlyQty: number;
  isDense: boolean;
  points: ConsigneeSalesPoint[];
  maxDistanceKm: number;
}

const HUB_PENALTY = 0.001;
const EPS = 1e-6;
const TOTAL_TIME_BUDGET_MS = 1500;
const MAX_NODES_PER_COMPONENT = 500_000;
const MAX_DOMINANCE_CANDS = 1500;
// 1 degree of latitude is ~111.195 km along a meridian; great-circle distance is always >= this.
const KM_PER_DEG_LAT = 111.19;

interface ComponentCandidate {
  globalIdx: number;
  potentialVolume: number;
  mask: Uint32Array;
  positiveMask: Uint32Array;
  bitCount: number;
}

function popcount32(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function isSubsetMask(a: Uint32Array, b: Uint32Array): boolean {
  for (let w = 0; w < a.length; w++) {
    if ((a[w] & ~b[w]) !== 0) return false;
  }
  return true;
}

function solveComponent(
  compGlobalIds: number[],
  salesPoints: ConsigneeSalesPoint[],
  candidateNeighborhoods: number[][],
  potentialVolumes: number[],
  deadlineMs: number,
): number[] {
  const m = compGlobalIds.length;
  const numWords = (m + 31) >>> 5;

  const globalToLocal = new Map<number, number>();
  const localQtys = new Float64Array(m);
  let allNonNegative = true;
  let totalPositiveVol = 0;

  for (let localIdx = 0; localIdx < m; localIdx++) {
    const gIdx = compGlobalIds[localIdx];
    globalToLocal.set(gIdx, localIdx);
    const qty = salesPoints[gIdx].totalQty;
    localQtys[localIdx] = qty;
    if (qty < 0) {
      allNonNegative = false;
    } else if (qty > 0) {
      totalPositiveVol += qty;
    }
  }

  // Build candidate list for this component sorted by potential volume descending
  const validGlobalCands = compGlobalIds
    .filter((gIdx) => potentialVolumes[gIdx] > 0)
    .sort((a, b) => potentialVolumes[b] - potentialVolumes[a]);

  if (validGlobalCands.length === 0) return [];

  // Deduplicate candidates that cover the exact same set of points
  const seenMasks = new Set<string>();
  const uniqueCands: ComponentCandidate[] = [];

  for (const gIdx of validGlobalCands) {
    const mask = new Uint32Array(numWords);
    const positiveMask = new Uint32Array(numWords);
    for (const nbrGlobal of candidateNeighborhoods[gIdx]) {
      const localIdx = globalToLocal.get(nbrGlobal);
      if (localIdx === undefined) continue;
      const wordIdx = localIdx >>> 5;
      const bit = 1 << (localIdx & 31);
      mask[wordIdx] |= bit;
      if (localQtys[localIdx] > 0) {
        positiveMask[wordIdx] |= bit;
      }
    }

    const key = mask.join(",");
    if (seenMasks.has(key)) continue;
    seenMasks.add(key);

    let bitCount = 0;
    for (let w = 0; w < numWords; w++) {
      bitCount += popcount32(mask[w]);
    }

    uniqueCands.push({
      globalIdx: gIdx,
      potentialVolume: potentialVolumes[gIdx],
      mask,
      positiveMask,
      bitCount,
    });
  }

  // Dominance reduction: when all point volumes are non-negative, any candidate whose
  // neighborhood is a subset of another candidate's neighborhood can never improve the objective.
  let cands: ComponentCandidate[];
  if (allNonNegative && uniqueCands.length <= MAX_DOMINANCE_CANDS) {
    uniqueCands.sort(
      (a, b) =>
        b.bitCount - a.bitCount || b.potentialVolume - a.potentialVolume,
    );
    const nonDominated: ComponentCandidate[] = [];
    for (const cand of uniqueCands) {
      let dominated = false;
      for (const kept of nonDominated) {
        if (isSubsetMask(cand.mask, kept.mask)) {
          dominated = true;
          break;
        }
      }
      if (!dominated) {
        nonDominated.push(cand);
      }
    }
    nonDominated.sort((a, b) => b.potentialVolume - a.potentialVolume);
    cands = nonDominated;
  } else {
    cands = uniqueCands;
  }

  const numCands = cands.length;
  if (numCands === 0) return [];

  const computeAddedVol = (
    candMask: Uint32Array,
    covered: Uint32Array,
  ): number => {
    let sum = 0;
    for (let w = 0; w < numWords; w++) {
      let diff = (candMask[w] & ~covered[w]) | 0;
      const base = w << 5;
      while (diff !== 0) {
        const lsb = diff & -diff;
        sum += localQtys[base | (31 - Math.clz32(lsb))];
        diff ^= lsb;
      }
    }
    return sum;
  };

  // Fast primal greedy heuristic to establish a strong initial lower bound
  const greedyCovered = new Uint32Array(numWords);
  const greedyUsed = new Uint8Array(numCands);
  const greedyHubs: number[] = [];
  let greedyVol = 0;

  while (true) {
    let bestCand = -1;
    let maxNewVolume = HUB_PENALTY;

    for (let c = 0; c < numCands; c++) {
      if (greedyUsed[c]) continue;
      const newVol = computeAddedVol(cands[c].mask, greedyCovered);
      if (newVol > maxNewVolume) {
        maxNewVolume = newVol;
        bestCand = c;
      }
    }

    if (bestCand === -1) break;

    greedyUsed[bestCand] = 1;
    greedyHubs.push(bestCand);
    greedyVol += maxNewVolume;
    const mask = cands[bestCand].mask;
    for (let w = 0; w < numWords; w++) {
      greedyCovered[w] |= mask[w];
    }
  }

  let bestHubs = greedyHubs.slice();
  let bestObjective = greedyVol - greedyHubs.length * HUB_PENALTY;

  // If 0 or 1 hub already covers all positive volume, it is provably optimal
  if (
    (greedyHubs.length <= 1 && greedyVol >= totalPositiveVol - EPS) ||
    numCands <= 1 ||
    performance.now() >= deadlineMs
  ) {
    return bestHubs.map((c) => cands[c].globalIdx);
  }

  // Exact MRV (Minimum Remaining Values) Branch-and-Bound with submodular top-t upper bound
  let nodesVisited = 0;
  let timedOut = false;

  const initialActive = new Array<number>(numCands);
  for (let c = 0; c < numCands; c++) {
    initialActive[c] = c;
  }

  function branchAndBound(
    chosenHubs: number[],
    covered: Uint32Array,
    currentVol: number,
    activeCands: number[],
  ): void {
    if (timedOut) return;

    nodesVisited++;
    if (
      nodesVisited >= MAX_NODES_PER_COMPONENT ||
      ((nodesVisited & 1023) === 0 && performance.now() >= deadlineMs)
    ) {
      timedOut = true;
      return;
    }

    const currentObj = currentVol - chosenHubs.length * HUB_PENALTY;
    if (currentObj > bestObjective + EPS) {
      bestObjective = currentObj;
      bestHubs = chosenHubs.slice();
    }

    if (activeCands.length === 0) return;

    // Filter active candidates to those covering at least one uncovered positive-volume point
    // and compute the union of all reachable uncovered positive-volume points.
    const unionMask = new Uint32Array(numWords);
    const usefulCands: number[] = [];
    const usefulGains: number[] = [];

    for (let i = 0; i < activeCands.length; i++) {
      const c = activeCands[i];
      const posMask = cands[c].positiveMask;
      let posGain = 0;
      for (let w = 0; w < numWords; w++) {
        let diff = (posMask[w] & ~covered[w]) | 0;
        if (diff !== 0) {
          unionMask[w] |= diff;
          const base = w << 5;
          while (diff !== 0) {
            const lsb = diff & -diff;
            posGain += localQtys[base | (31 - Math.clz32(lsb))];
            diff ^= lsb;
          }
        }
      }
      if (posGain > 0) {
        usefulCands.push(c);
        usefulGains.push(posGain);
      }
    }

    if (usefulCands.length === 0) return;

    // Total positive volume reachable by any combination of remaining candidates
    let maxRemainingVol = 0;
    for (let w = 0; w < numWords; w++) {
      let word = unionMask[w] | 0;
      const base = w << 5;
      while (word !== 0) {
        const lsb = word & -word;
        maxRemainingVol += localQtys[base | (31 - Math.clz32(lsb))];
        word ^= lsb;
      }
    }

    // Order useful candidates by marginal positive gain descending
    const order = usefulCands.map((c, idx) => ({ c, gain: usefulGains[idx] }));
    order.sort((a, b) => b.gain - a.gain);

    // Submodular top-t upper bound: any t additional hubs can add at most
    // min(maxRemainingVol, sum of top-t individual gains) while incurring t * HUB_PENALTY.
    const h = chosenHubs.length;
    let cumGain = 0;
    let canBeat = false;
    for (let t = 1; t <= order.length; t++) {
      cumGain += order[t - 1].gain;
      const boundedVol = cumGain < maxRemainingVol ? cumGain : maxRemainingVol;
      if (
        currentVol + boundedVol - (h + t) * HUB_PENALTY >
        bestObjective + EPS
      ) {
        canBeat = true;
        break;
      }
      if (cumGain >= maxRemainingVol) break;
    }

    if (!canBeat) return;

    // Pick the uncovered positive point with the fewest covering candidates (MRV heuristic)
    let pivotPoint = -1;
    let minCoverCount = Infinity;
    let pivotQty = -1;

    for (let w = 0; w < numWords; w++) {
      let word = unionMask[w] | 0;
      const base = w << 5;
      while (word !== 0) {
        const lsb = word & -word;
        const p = base | (31 - Math.clz32(lsb));
        word ^= lsb;

        const pBit = 1 << (p & 31);
        let count = 0;
        for (let i = 0; i < order.length; i++) {
          if ((cands[order[i].c].positiveMask[w] & pBit) !== 0) {
            count++;
            if (count > minCoverCount) break;
          }
        }

        const pQty = localQtys[p];
        if (
          count < minCoverCount ||
          (count === minCoverCount && pQty > pivotQty)
        ) {
          minCoverCount = count;
          pivotPoint = p;
          pivotQty = pQty;
        }
      }
    }

    if (pivotPoint === -1) return;

    const pivotWord = pivotPoint >>> 5;
    const pivotBit = 1 << (pivotPoint & 31);

    const coveringCands: number[] = [];
    const remainingSet = new Set<number>();
    for (let i = 0; i < order.length; i++) {
      const c = order[i].c;
      remainingSet.add(c);
      if ((cands[c].positiveMask[pivotWord] & pivotBit) !== 0) {
        coveringCands.push(c);
      }
    }

    // Disjoint partition: either one of coveringCands is chosen (first one in order),
    // or none of coveringCands is chosen (pivotPoint remains uncovered).
    for (let i = 0; i < coveringCands.length; i++) {
      const candIdx = coveringCands[i];
      remainingSet.delete(candIdx);

      const newCovered = new Uint32Array(numWords);
      const candMask = cands[candIdx].mask;
      for (let w = 0; w < numWords; w++) {
        newCovered[w] = covered[w] | candMask[w];
      }
      const addedVol = computeAddedVol(candMask, covered);

      chosenHubs.push(candIdx);
      branchAndBound(
        chosenHubs,
        newCovered,
        currentVol + addedVol,
        Array.from(remainingSet),
      );
      chosenHubs.pop();

      if (timedOut) return;
    }

    // Branch where pivotPoint is skipped (only explore if remaining volume without pivotPoint can beat bestObjective)
    if (
      remainingSet.size > 0 &&
      currentVol + (maxRemainingVol - pivotQty) - (h + 1) * HUB_PENALTY >
        bestObjective + EPS
    ) {
      branchAndBound(chosenHubs, covered, currentVol, Array.from(remainingSet));
    }
  }

  branchAndBound([], new Uint32Array(numWords), 0, initialActive);

  return bestHubs.map((c) => cands[c].globalIdx);
}

export function computeMilpClusters(
  salesPoints: ConsigneeSalesPoint[],
  radiusKm: number,
  numMonths: number,
): Cluster[] {
  if (salesPoints.length === 0) return [];

  // Merge points that share the same consigneeName and destination (city, region)
  const mergedMap = new Map<string, ConsigneeSalesPoint>();
  for (const p of salesPoints) {
    const key = `${p.consigneeName}\0${p.city}\0${p.region}`;
    const existing = mergedMap.get(key);
    if (existing) {
      existing.totalQty += p.totalQty;
    } else {
      mergedMap.set(key, { ...p });
    }
  }
  const mergedPoints = Array.from(mergedMap.values());

  const n = mergedPoints.length;

  // Step 1: Pre-calculate symmetric candidate neighborhoods within radiusKm
  const candidateNeighborhoods: number[][] = Array.from(
    { length: n },
    (_, i) => [i],
  );
  const maxLatDiff = radiusKm / KM_PER_DEG_LAT + 1e-6;

  for (let i = 0; i < n; i++) {
    const pi = mergedPoints[i];
    for (let j = i + 1; j < n; j++) {
      const pj = mergedPoints[j];
      if (Math.abs(pi.lat - pj.lat) > maxLatDiff) continue;
      if (calculateDistance(pi.lat, pi.lng, pj.lat, pj.lng) <= radiusKm) {
        candidateNeighborhoods[i].push(j);
        candidateNeighborhoods[j].push(i);
      }
    }
  }

  const neighborSets: Set<number>[] = candidateNeighborhoods.map(
    (nbrs) => new Set(nbrs),
  );

  // Potential volume if candidate j is chosen as a hub center
  const potentialVolumes: number[] = candidateNeighborhoods.map((neighbors) =>
    neighbors.reduce((sum, idx) => sum + mergedPoints[idx].totalQty, 0),
  );

  // Step 2: Decompose into independent connected components and solve each component
  const visited = new Uint8Array(n);
  const components: number[][] = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const comp: number[] = [];
    const queue: number[] = [i];
    visited[i] = 1;

    for (let head = 0; head < queue.length; head++) {
      const curr = queue[head];
      comp.push(curr);
      for (const nbr of candidateNeighborhoods[curr]) {
        if (!visited[nbr]) {
          visited[nbr] = 1;
          queue.push(nbr);
        }
      }
    }
    components.push(comp);
  }

  // Solve smaller components first so easy regions reach proven optimality immediately
  // and complex components receive the bulk of the remaining time budget.
  components.sort((a, b) => a.length - b.length);

  const globalDeadline = performance.now() + TOTAL_TIME_BUDGET_MS;
  const bestHubs: number[] = [];

  for (let cIdx = 0; cIdx < components.length; cIdx++) {
    const remainingComponents = components.length - cIdx;
    const now = performance.now();
    const remainingMs = Math.max(0, globalDeadline - now);
    const compDeadline = now + remainingMs / remainingComponents;

    const compHubs = solveComponent(
      components[cIdx],
      mergedPoints,
      candidateNeighborhoods,
      potentialVolumes,
      compDeadline,
    );
    bestHubs.push(...compHubs);
  }

  // Compute initial hub assignments for 2-opt center refinement
  const bestAssignments = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let bestHub = -1;
    let maxHubVol = -1;
    for (const h of bestHubs) {
      if (neighborSets[h].has(i) && potentialVolumes[h] > maxHubVol) {
        maxHubVol = potentialVolumes[h];
        bestHub = h;
      }
    }
    bestAssignments[i] = bestHub;
  }

  // Step 3: Local 2-opt Refinement to align hub centers with peak density points
  for (let hIdx = 0; hIdx < bestHubs.length; hIdx++) {
    const currentHub = bestHubs[hIdx];
    const clusterPointsIdx: number[] = [];
    for (let i = 0; i < n; i++) {
      if (bestAssignments[i] === currentHub) {
        clusterPointsIdx.push(i);
      }
    }

    let bestCenter = currentHub;
    let maxCenterVol = -1;

    for (const candCenter of candidateNeighborhoods[currentHub]) {
      const candSet = neighborSets[candCenter];
      const valid = clusterPointsIdx.every((pIdx) => candSet.has(pIdx));

      if (valid) {
        const candVol = potentialVolumes[candCenter];
        if (candVol > maxCenterVol) {
          maxCenterVol = candVol;
          bestCenter = candCenter;
        }
      }
    }

    bestHubs[hIdx] = bestCenter;
  }

  // Step 4: Assign points strictly to their closest hub center within radiusKm
  const finalClustersMap = new Map<number, ConsigneeSalesPoint[]>();
  for (const h of bestHubs) {
    finalClustersMap.set(h, []);
  }

  for (let i = 0; i < n; i++) {
    const p = mergedPoints[i];
    let closestHub = -1;
    let minDist = Infinity;

    for (const h of bestHubs) {
      const dist = calculateDistance(
        p.lat,
        p.lng,
        mergedPoints[h].lat,
        mergedPoints[h].lng,
      );
      if (dist <= radiusKm && dist < minDist) {
        minDist = dist;
        closestHub = h;
      }
    }

    if (closestHub !== -1) {
      finalClustersMap.get(closestHub)!.push(p);
    }
  }

  // Step 5: Build final Cluster objects
  const clusters: Cluster[] = [];
  let clusterIdx = 0;

  for (const [hubIdx, points] of finalClustersMap.entries()) {
    if (points.length === 0) continue;

    const hubPoint = mergedPoints[hubIdx];
    const totalQty = points.reduce(
      (sum: number, p: ConsigneeSalesPoint) => sum + p.totalQty,
      0,
    );
    const avgMonthlyQty = totalQty / numMonths;

    let maxDist = 0;
    points.forEach((p: ConsigneeSalesPoint) => {
      const d = calculateDistance(hubPoint.lat, hubPoint.lng, p.lat, p.lng);
      if (d > maxDist) maxDist = d;
    });

    clusters.push({
      id: `cluster-milp-${clusterIdx++}-${hubPoint.lat}-${hubPoint.lng}`,
      center: { lat: hubPoint.lat, lng: hubPoint.lng },
      hubName: `${hubPoint.city}, ${hubPoint.region}`,
      totalQty,
      avgMonthlyQty,
      isDense: false,
      points,
      maxDistanceKm: maxDist,
    });
  }

  return clusters;
}
