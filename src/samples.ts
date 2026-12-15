export interface Sample {
  readonly name: string
  readonly url: string
}

export const samples: readonly [Sample, Sample] = [
  { name: 'Tide Guide.pdf', url: '/samples/tide-guide.pdf' },
  { name: 'North Cove.pdf', url: '/samples/north-cove.pdf' },
]

export function sampleByName(name: string): Sample | undefined {
  return samples.find(sample => sample.name === name)
}

export function otherSample(sample: Sample): Sample {
  return sample === samples[0] ? samples[1] : samples[0]
}

export async function fetchSample(sample: Sample): Promise<File> {
  const response = await fetch(sample.url, { credentials: 'same-origin', redirect: 'error' })
  if (response.status !== 200) throw new Error('无法取回示例 PDF，请检查网络后重试')
  const blob = await response.blob()
  if (!blob.size) throw new Error('无法取回示例 PDF，请检查网络后重试')
  return new File([blob], sample.name, { type: 'application/pdf' })
}
