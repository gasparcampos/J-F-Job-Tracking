import { NextRequest, NextResponse } from 'next/server';
import { jobsDB } from '@/lib/json-db';
import { routeSheetText } from '@/lib/job-router';
import { purchaseOrdersDB } from '@/lib/po-db';
import { suggestSpec } from '@/lib/po-spec';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET ?jobId=&supplierId=&description= -> the SPEC for that job on a PO to
 * that supplier, from the job's router (see po-spec.ts). The first read of a
 * router takes a couple of seconds (it's a scan).
 */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const job = await jobsDB.findById(params.get('jobId') ?? '');
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    const [history, router] = await Promise.all([purchaseOrdersDB.specs(), routeSheetText(job)]);
    return NextResponse.json(
      suggestSpec(history, {
        supplierId: params.get('supplierId') ?? '',
        description: params.get('description') ?? '',
        partNumber: job.partNumber,
        dwgNumber: job.dwgNumber,
        customer: job.customer,
        router,
      })
    );
  } catch (error) {
    console.error('Error suggesting a PO spec:', error);
    return NextResponse.json({ error: 'Failed to find the spec' }, { status: 500 });
  }
}
