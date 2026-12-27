export type FitnessGoal = 'fat_loss' | 'muscle_gain' | 'maintain';

export interface BodyAnalyticsInput {
  weightKg?: number | null;
  heightCm?: number | null;
  age?: number | null;
  gender?: string;
  waistCm?: number | null;
  neckCm?: number | null;
  hipCm?: number | null;
  bodyFatPct?: number | null;
  goal?: FitnessGoal;
  monthlyDays?: number;
}

export interface BodyAnalyticsResult {
  bmi: number | null;
  bmiCategory: { label: string; tier: 'underweight' | 'healthy' | 'caution' | 'high' } | null;
  idealWeightRangeKg: [number, number] | null;
  whtr: number | null;
  whtrStatus: string | null;
  estimatedBodyFatPct: number | null;
  bodyFatSource: 'logged' | 'navy' | null;
  leanMassKg: number | null;
  bmr: number | null;
  tdee: number | null;
  targetCalories: number | null;
  activityLabel: string;
  proteinGrams: number;
  waterGlasses: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export const classifyBmi = (bmi: number): { label: string; tier: 'underweight' | 'healthy' | 'caution' | 'high' } => {
  if (bmi < 18.5) return { label: 'Underweight', tier: 'underweight' };
  if (bmi < 23.0) return { label: 'Healthy (Optimal)', tier: 'healthy' };
  if (bmi < 25.0) return { label: 'Overweight Risk (Asian)', tier: 'caution' };
  if (bmi < 30.0) return { label: 'Overweight', tier: 'high' };
  return { label: 'Obese', tier: 'high' };
};

export const computeBodyAnalytics = ({
  weightKg,
  heightCm,
  age,
  gender = 'Male',
  waistCm,
  neckCm,
  hipCm,
  bodyFatPct,
  goal = 'maintain',
  monthlyDays = 0,
}: BodyAnalyticsInput): BodyAnalyticsResult => {
  const w = Number(weightKg) > 0 ? Number(weightKg) : null;
  const h = Number(heightCm) >= 80 ? Number(heightCm) : null;
  const a = Number(age) >= 10 ? Number(age) : null;

  let bmi: number | null = null;
  let bmiCategory: BodyAnalyticsResult['bmiCategory'] = null;
  let idealWeightRangeKg: [number, number] | null = null;
  if (w && h) {
    const hm = h / 100;
    bmi = round1(w / (hm * hm));
    bmiCategory = classifyBmi(bmi);
    idealWeightRangeKg = [round1(18.5 * hm * hm), round1(22.9 * hm * hm)];
  }

  let whtr: number | null = null;
  let whtrStatus: string | null = null;
  if (h && Number(waistCm) > 0) {
    whtr = Math.round((Number(waistCm) / h) * 100) / 100;
    whtrStatus = whtr < 0.5 ? 'Healthy (<0.50)' : whtr < 0.6 ? 'Borderline (0.50–0.59)' : 'High Central Risk (>=0.60)';
  }

  let estimatedBodyFatPct = Number(bodyFatPct) > 0 ? round1(Number(bodyFatPct)) : null;
  let bodyFatSource: 'logged' | 'navy' | null = estimatedBodyFatPct ? 'logged' : null;
  if (estimatedBodyFatPct === null && h && Number(waistCm) > 0 && Number(neckCm) > 0) {
    const isFemale = String(gender).toLowerCase() === 'female';
    if (isFemale && Number(hipCm) > 0 && Number(waistCm) + Number(hipCm) - Number(neckCm) > 0) {
      const bf =
        495 /
          (1.29579 -
            0.35004 * Math.log10(Number(waistCm) + Number(hipCm) - Number(neckCm)) +
            0.221 * Math.log10(h)) -
        450;
      if (Number.isFinite(bf) && bf >= 4 && bf <= 65) {
        estimatedBodyFatPct = round1(bf);
        bodyFatSource = 'navy';
      }
    } else if (!isFemale && Number(waistCm) - Number(neckCm) > 0) {
      const bf =
        495 /
          (1.0324 -
            0.19077 * Math.log10(Number(waistCm) - Number(neckCm)) +
            0.15456 * Math.log10(h)) -
        450;
      if (Number.isFinite(bf) && bf >= 3 && bf <= 60) {
        estimatedBodyFatPct = round1(bf);
        bodyFatSource = 'navy';
      }
    }
  }

  const leanMassKg = w && estimatedBodyFatPct !== null ? round1(w * (1 - estimatedBodyFatPct / 100)) : null;

  const activity =
    monthlyDays >= 20
      ? { multiplier: 1.72, label: 'Very Active (5–6x/wk)' }
      : monthlyDays >= 12
      ? { multiplier: 1.55, label: 'Consistent (3–4x/wk)' }
      : monthlyDays >= 5
      ? { multiplier: 1.4, label: 'Moderate (1–2x/wk)' }
      : { multiplier: 1.25, label: 'Light / Getting Started' };

  let bmr: number | null = null;
  let tdee: number | null = null;
  let targetCalories: number | null = null;
  if (w && h && a) {
    const gOffset = String(gender).toLowerCase() === 'female' ? -161 : String(gender).toLowerCase() === 'other' ? -78 : 5;
    bmr = Math.round(10 * w + 6.25 * h - 5 * a + gOffset);
    tdee = Math.round(bmr * activity.multiplier);
    if (goal === 'fat_loss') targetCalories = Math.max(Math.round(bmr * 0.9), 1200, tdee - 450);
    else if (goal === 'muscle_gain') targetCalories = tdee + 280;
    else targetCalories = tdee;
  }

  const proteinFactor = goal === 'muscle_gain' ? 2.0 : goal === 'fat_loss' ? 1.9 : 1.5;
  const proteinGrams = w ? Math.max(50, Math.min(240, Math.round(w * proteinFactor))) : 80;
  const waterGlasses = w ? Math.max(8, Math.min(16, Math.round((w * 35) / 250))) : 8;

  return {
    bmi,
    bmiCategory,
    idealWeightRangeKg,
    whtr,
    whtrStatus,
    estimatedBodyFatPct,
    bodyFatSource,
    leanMassKg,
    bmr,
    tdee,
    targetCalories,
    activityLabel: activity.label,
    proteinGrams,
    waterGlasses,
  };
};
