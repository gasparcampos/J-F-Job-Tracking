import { NextRequest, NextResponse } from 'next/server';
import { jobsDB } from '@/lib/json-db';
import { routeSheetText } from '@/lib/job-router';
import { purchaseOrdersDB } from '@/lib/po-db';
import { samePrint, suggestSpec, typedSpecRev } from '@/lib/po-spec';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET ?jobId=&supplierId=&description= -> the SPEC for that job on a PO to
 * that supplier, from the job's router (see po-spec.ts). The first read of a
 * router takes a couple of seconds (it's a scan).
 *
 * Material ordered before there's a work order: ?print= (DWG#) instead of
 * jobId uses the last job with that print, if any, and the past POs.
 * &spec= (written by hand) looks up only its REV.
 */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const jobId = params.get('jobId');
    const print = params.get('print') ?? '';
    const typed = params.get('spec') ?? '';
    const job = jobId ? await jobsDB.findById(jobId) : await lastJobOf(print);
    if (jobId && !job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    const [history, router] = await Promise.all([purchaseOrdersDB.specs(), job ? routeSheetText(job) : '']);
    if (typed) return NextResponse.json(typedSpecRev(history, typed, router));
    const found = suggestSpec(history, {
      supplierId: params.get('supplierId') ?? '',
      description: params.get('description') ?? '',
      partNumber: job?.partNumber ?? print,
      dwgNumber: job?.dwgNumber,
      customer: job?.customer,
      router,
    });
    if (!jobId) {
      if (found.from === 'router') found.job = String(job?.jobNumber ?? '');
      else if (!found.from) found.warning ??= 'No spec found for this print';
    }
    return NextResponse.json(found);
  } catch (error) {
    console.error('Error suggesting a PO spec:', error);
    return NextResponse.json({ error: 'Failed to find the spec' }, { status: 500 });
  }
}

/** The newest job with this DWG# / PART#, shipped or not. */
async function lastJobOf(print: string) {
  if (!print) return undefined;
  const jobs = (await jobsDB.findAll()).filter((j) => samePrint(print, j.dwgNumber, j.partNumber));
  const num = (j: (typeof jobs)[number]) => Number(String(j.jobNumber ?? '').replace(/\D/g, '')) || 0;
  return jobs.sort((a, b) => num(b) - num(a))[0];
}
