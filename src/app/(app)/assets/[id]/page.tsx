import { EquipmentPanel } from "@/components/equipment-panel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, ilike, or } from "drizzle-orm";
import QRCode from "qrcode";
import { setPin } from "@/app/actions/maps";
import { ActionForm, Submit } from "@/components/action-form";
import { MapLook } from "@/components/map-look";
import { PinPicker } from "@/components/pin-picker";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, Detail, Empty, PageHeader, Tag, buttonClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { getAsset } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { schedule } from "@/lib/capital";
import { captureKind, dueState, monthsAfter, vendorNamed } from "@/lib/capture";
import { daysBetween, describeInterval, formatDate, todayIn } from "@/lib/dates";
import { listMaps } from "@/lib/maps";
import { dollars } from "@/lib/money";
import { locationOptions } from "@/lib/queries";
import { listWorkOrders } from "@/lib/work-order-list";

const { workOrders, pmTasks, invoiceLines, vendors } = schema;

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, hidden, user } = await requireTab("assets");
  const asset = await getAsset(org.id, (await params).id);
  if (!asset) notFound();
  const db = await getDb();
  const today = todayIn(org.timezone);
  const url = `${await baseUrl()}/a/${asset.code}`;
  const stats = await db.select({ id: schema.thermostats.id, name: schema.thermostats.name, locationId: schema.thermostats.locationId }).from(schema.thermostats).where(and(eq(schema.thermostats.assetId, asset.id), eq(schema.thermostats.orgId, org.id)));
  const [history, tasks, locs, qr, maps] = await Promise.all([
    listWorkOrders(org.id, { where: eq(workOrders.assetId, asset.id), limit: 50 }),
    db
      .select()
      .from(pmTasks)
      // an extinguisher is also covered by the tasks that service every extinguisher
      .where(and(eq(pmTasks.orgId, org.id), asset.kind === "extinguisher" ? or(eq(pmTasks.assetId, asset.id), ilike(pmTasks.title, "Fire extinguisher%")) : eq(pmTasks.assetId, asset.id)))
      .orderBy(asc(pmTasks.nextDueDate)),
    locationOptions(org.id),
    QRCode.toDataURL(url, { margin: 1, width: 320 }),
    listMaps(org.id),
  ]);
  // bill lines charged to this unit, including lines on bills that covered several units
  const billed = await db
    .select({ l: invoiceLines, woId: workOrders.id, number: workOrders.number, date: workOrders.invoiceDate, vendor: vendors.name })
    .from(invoiceLines)
    .innerJoin(workOrders, eq(workOrders.id, invoiceLines.workOrderId))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(and(eq(invoiceLines.assetId, asset.id), eq(invoiceLines.orgId, org.id)))
    .orderBy(desc(workOrders.invoiceDate), asc(invoiceLines.position))
    .limit(200);
  // its share of lines that covered several units
  const sharedLines = await db
    .select({ l: invoiceLines, share: schema.invoiceLineAssets.shareCents, woId: workOrders.id, number: workOrders.number, date: workOrders.invoiceDate, vendor: vendors.name })
    .from(schema.invoiceLineAssets)
    .innerJoin(invoiceLines, eq(invoiceLines.id, schema.invoiceLineAssets.lineId))
    .innerJoin(workOrders, eq(workOrders.id, invoiceLines.workOrderId))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(and(eq(schema.invoiceLineAssets.assetId, asset.id), eq(schema.invoiceLineAssets.orgId, org.id)))
    .limit(200);
  for (const s of sharedLines)
    billed.push({ l: { ...s.l, amountCents: s.share, quantity: null, unitCents: null, description: `${s.l.description} (this unit's share)` }, woId: s.woId, number: s.number, date: s.date, vendor: s.vendor });
  billed.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const billedTotal = billed.reduce((s, b) => s + (b.l.amountCents ?? 0), 0);
  const basis = asset.purchaseCost ?? asset.replacementCost;
  const thisYear = Number(today.slice(0, 4));
  const years =
    basis && asset.installDate && asset.expectedLifeYears && asset.expectedLifeYears <= 60
      ? schedule(basis, Number(asset.installDate.slice(0, 4)), asset.expectedLifeYears)
      : null;
  const location = locs.find((l) => l.id === asset.locationId)?.label;

  const ageYears = asset.installDate ? daysBetween(asset.installDate, today) / 365.25 : null;
  const remaining = ageYears !== null && asset.expectedLifeYears ? asset.expectedLifeYears - ageYears : null;
  const kind = captureKind(asset.kind);
  const company = asset.details.servicedBy;
  const companyVendor = company && !hidden.includes("vendors") ? vendorNamed(company, await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, org.id))) : null;
  const tagDue = asset.details.lastInspected ? monthsAfter(asset.details.lastInspected, 12) : null;
  const inWarranty = asset.warrantyExpires ? asset.warrantyExpires >= today : null;

  return (
    <>
      <PageHeader
        back={{ href: "/assets", label: "Assets" }}
        title={asset.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {kind && <Tag>{kind.name}</Tag>}
            <Tag>{asset.category}</Tag>
            {asset.status === "retired" && <Tag>Retired</Tag>}
            {location && <span>{location}</span>}
          </span>
        }
        action={
          <>
            <Link href={`/assets/${asset.id}/edit`} className={secondaryButtonClass}>Edit</Link>
            <Link href={`/work-orders/new?asset=${asset.id}`} className={buttonClass}>New work order</Link>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card className="p-5">
            {asset.photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/files/${asset.photo}`} alt={asset.name} className="mb-4 max-h-64 w-full rounded-lg object-cover" />
            )}
            {asset.photos.length > 0 && (
              <div className="mb-4 flex flex-wrap gap-2" data-more-photos>
                {asset.photos.map((p) => (
                  <a key={p} href={`/files/${p}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/files/${p}`} alt={`Another photo of ${asset.name}`} className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
                  </a>
                ))}
              </div>
            )}
            {kind && (
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3" data-kind-details>
                {kind.fields
                  .filter((f) => !f.long)
                  .map((f) => (
                    <Detail key={f.key} label={f.label}>
                      {f.key === "servicedBy" && company ? (
                        <span data-service-company>
                          {companyVendor ? (
                            <Link href={`/vendors/${companyVendor.id}`} className="font-medium text-brand hover:underline">
                              {company}
                            </Link>
                          ) : (
                            <>
                              {company}
                              {!hidden.includes("vendors") && (
                                <Link href={`/vendors/new?name=${encodeURIComponent(company)}${asset.details.companyPhone ? `&phone=${encodeURIComponent(asset.details.companyPhone)}` : ""}`} className="block text-xs font-medium text-brand hover:underline">
                                  Add as a vendor
                                </Link>
                              )}
                            </>
                          )}
                        </span>
                      ) : f.date && asset.details[f.key] ? (
                        formatDate(asset.details[f.key])
                      ) : (
                        asset.details[f.key]
                      )}
                    </Detail>
                  ))}
                {kind.id === "extinguisher" && (
                  <Detail label="Service due">
                    {tagDue && (
                      <span className={dueState(tagDue, today) === "overdue" ? "font-medium text-red-700" : dueState(tagDue, today) === "soon" ? "font-medium text-amber-700" : ""}>
                        {formatDate(tagDue)}
                        {dueState(tagDue, today) === "overdue" && " (overdue)"}
                      </span>
                    )}
                  </Detail>
                )}
                {kind.fields
                  .filter((f) => f.long && asset.details[f.key])
                  .map((f) => (
                    <div key={f.key} className="col-span-2 sm:col-span-3">
                      <Detail label={f.label}>
                        <span className="whitespace-pre-wrap">{asset.details[f.key]}</span>
                      </Detail>
                    </div>
                  ))}
              </dl>
            )}
            <dl className={kind ? "hidden" : "grid grid-cols-2 gap-4 sm:grid-cols-3"}>
              {stats.length > 0 && (
                <Detail label={stats.length === 1 ? "Thermostat" : "Thermostats"}>
                  <span data-asset-thermostats>
                    {stats.map((t, i) => (
                      <span key={t.id}>
                        {i > 0 && ", "}
                        <Link href="/thermostats" className="font-medium text-brand hover:underline">
                          {t.name}
                        </Link>
                        {t.locationId && locs.find((l) => l.id === t.locationId) && <span className="text-slate-500"> ({locs.find((l) => l.id === t.locationId)!.label})</span>}
                      </span>
                    ))}
                  </span>
                </Detail>
              )}
              <Detail label="Manufacturer">{asset.manufacturer}</Detail>
              <Detail label="Model">{asset.model}</Detail>
              <Detail label="Serial number">{asset.serialNumber}</Detail>
              <Detail label="Installed">
                {asset.installDate && (
                  <>
                    {formatDate(asset.installDate)}
                    {ageYears !== null && ageYears >= 0 && <span className="text-slate-500"> ({ageYears.toFixed(1)} yrs)</span>}
                  </>
                )}
              </Detail>
              <Detail label="Warranty">
                {asset.warrantyExpires && (
                  <span className={inWarranty ? "font-medium text-emerald-700" : "text-slate-600"}>
                    {inWarranty ? "Covered until " : "Expired "}
                    {formatDate(asset.warrantyExpires)}
                  </span>
                )}
              </Detail>
              <Detail label="Expected life">
                {asset.expectedLifeYears !== null && (
                  <>
                    {asset.expectedLifeYears} yrs
                    {remaining !== null && (
                      <span className={remaining < 2 ? "font-medium text-red-700" : "text-slate-500"}>
                        {remaining > 0 ? ` (about ${Math.ceil(remaining)} left)` : " (past due)"}
                      </span>
                    )}
                  </>
                )}
              </Detail>
              <Detail label="Price paid">
                {asset.purchaseCost !== null && `$${asset.purchaseCost.toLocaleString("en-US")}`}
              </Detail>
              <Detail label="Replacement cost">
                {asset.replacementCost !== null && `$${asset.replacementCost.toLocaleString("en-US")}`}
              </Detail>
            </dl>
            {asset.notes && <p className="mt-4 whitespace-pre-wrap border-t border-slate-100 pt-4 text-sm text-slate-700">{asset.notes}</p>}
          </Card>

          {user.role === "admin" && !kind && (
            <EquipmentPanel asset={asset} invoices={!hidden.includes("invoices") && !hidden.includes("work-orders")} />
          )}

          <section>
            <h2 className="mb-2 font-semibold text-slate-900">Scheduled maintenance</h2>
            {tasks.length ? (
              <Card className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <Link key={t.id} href={`/maintenance/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                    <span className="truncate font-medium text-slate-900">{t.title}</span>
                    <span className="shrink-0 text-sm text-slate-500">
                      {describeInterval(t.intervalValue, t.intervalUnit)} · next {formatDate(t.nextDueDate)}
                    </span>
                  </Link>
                ))}
              </Card>
            ) : (
              <Empty title="Nothing scheduled">
                <Link href={kind?.id === "extinguisher" ? "/maintenance/new?template=extinguisher-annual" : `/maintenance/new?asset=${asset.id}`} className="font-medium text-brand hover:underline">
                  {kind?.id === "extinguisher" ? "Set up the yearly service for every extinguisher" : "Add a recurring task for this asset"}
                </Link>
              </Empty>
            )}
          </section>

          {years && (
            <details className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <summary className="cursor-pointer font-semibold text-slate-900">
                Depreciation, year by year{" "}
                <span className="font-normal text-slate-500">
                  · ${Math.round(basis! / asset.expectedLifeYears!).toLocaleString("en-US")} a year{asset.purchaseCost === null && " (estimate: no price paid entered)"}
                </span>
              </summary>
              <table className="mt-3 w-full text-right text-sm tabular-nums">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr className="border-b border-slate-200">
                    <th className="py-1.5 text-left font-semibold">Year</th>
                    <th className="px-2 py-1.5 font-semibold">Depreciation</th>
                    <th className="px-2 py-1.5 font-semibold">Total so far</th>
                    <th className="py-1.5 pl-2 font-semibold">Book value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {years.map((y) => (
                    <tr key={y.year} className={y.year === thisYear ? "bg-emerald-50 font-semibold" : ""}>
                      <td className="py-1.5 text-left">{y.year}{y.year === thisYear && " (this year)"}</td>
                      <td className="px-2 py-1.5">{dollars(Math.round(y.depreciation * 100))}</td>
                      <td className="px-2 py-1.5">{dollars(Math.round(y.total * 100))}</td>
                      <td className="py-1.5 pl-2">{dollars(Math.round(y.bookValue * 100))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500">Straight-line over the expected life, for planning. Not tax depreciation.</p>
            </details>
          )}

          {billed.length > 0 && (
            <section>
              <h2 className="mb-2 font-semibold text-slate-900">
                Billed to this unit <span className="font-normal text-slate-500">· {dollars(billedTotal)} across {billed.length} line{billed.length === 1 ? "" : "s"}</span>
              </h2>
              <Card className="divide-y divide-slate-100">
                {billed.map((b) => (
                  <Link key={b.l.id} href={`/work-orders/${b.woId}`} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm hover:bg-slate-50">
                    <span className="min-w-0">
                      <span className="block text-slate-900">{b.l.description}</span>
                      <span className="block text-xs text-slate-500">
                        {[b.date ? formatDate(b.date) : null, b.vendor, `Work order #${b.number}`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 font-medium tabular-nums text-slate-900">{b.l.amountCents !== null ? dollars(b.l.amountCents) : ""}</span>
                  </Link>
                ))}
              </Card>
            </section>
          )}

          <section>
            <h2 className="mb-2 font-semibold text-slate-900">Service history</h2>
            {history.length ? <WorkOrderList rows={history} today={today} /> : <Empty title="No work orders yet" />}
          </section>
        </div>

        <div className="space-y-6">
        <Card className="h-fit p-5 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={`QR code for ${asset.name}`} width={200} height={200} className="mx-auto" />
          <p className="mt-2 font-mono text-lg font-semibold tracking-widest">{asset.code}</p>
          <p className="mt-2 text-sm text-slate-500">
            Stick this label on the equipment. Anyone who scans it can report a problem with it, no login needed.
          </p>
          <Link href={`/assets/labels?id=${asset.id}`} className={`${secondaryButtonClass} mt-4 w-full`}>
            Print this label
          </Link>
        </Card>
        {maps.length > 0 && (
          <Card className="p-5">
            <h2 className="mb-3 font-semibold text-slate-900">Where it is</h2>
            {maps.length > 0 && (
              <ActionForm key={`${asset.pinMapId}|${asset.pinX}|${asset.pinY}`} action={setPin.bind(null, "asset", asset.id)} className="space-y-3">
                <PinPicker maps={maps} initial={asset} open={!!asset.pinMapId} />
                <Submit variant="secondary" className="w-full">Save pin</Submit>
              </ActionForm>
            )}
            <div className="mt-4 border-t border-slate-100 pt-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">How it looks on the map</h3>
              <MapLook asset={asset} />
            </div>
          </Card>
        )}
        </div>
      </div>
    </>
  );
}
