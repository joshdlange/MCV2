import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowUp, ArrowDown, DollarSign, BarChart3, ExternalLink, ShoppingCart, AlertCircle } from "lucide-react";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Area,
  AreaChart,
} from "recharts";
import {
  MarketTrendsData,
  Mover,
  ActiveListing,
  RawMarketData,
  TimeRange,
  medianChange,
  comparablePoints,
  mapRawMarketDataToMarketTrendsData,
  filterTrendDataByRange,
  formatChartLabels,
  formatObservationDate,
  hasEnoughData,
  INSUFFICIENT_HISTORY_MESSAGE,
} from "@/lib/marketSentiment";
import { EpnDisclosure } from "@/components/EpnDisclosure";
import { CollectionValueList } from "@/components/collection/collection-value-list";

function StatTile({ 
  label, 
  value, 
  subtext, 
  subtextColor,
  icon: Icon,
}: { 
  label: string; 
  value: string; 
  subtext: string;
  subtextColor?: string;
  icon: typeof DollarSign;
}) {
  return (
    <Card className="bg-white shadow-sm border-0 rounded-xl">
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
          <Icon className="h-4 w-4 text-gray-400" />
        </div>
        <div className="text-xl font-bold text-gray-900">{value}</div>
        <p className={`text-xs mt-0.5 ${subtextColor || 'text-gray-500'}`}>{subtext}</p>
      </CardContent>
    </Card>
  );
}

function MoverRow({ mover, isGainer }: { mover: Mover; isGainer: boolean }) {
  const formatPrice = (price: number) => `$${price.toFixed(2)}`;
  const percentFormatted = `${mover.pctVsMedian > 0 ? '+' : ''}${mover.pctVsMedian.toFixed(1)}%`;

  const handleClick = () => {
    if (mover.itemUrl) {
      window.open(mover.itemUrl, '_blank', 'noopener');
    }
  };

  return (
    <div 
      onClick={handleClick}
      className={`flex items-center justify-between py-2.5 px-3 border-l-3 border-l-gray-300 bg-gray-50/60 rounded-r-lg mb-1.5 last:mb-0 ${mover.itemUrl ? 'cursor-pointer hover:bg-gray-50' : ''}`}
    >
      <div className="flex items-center gap-2.5 flex-1 min-w-0">
        {mover.imageUrl ? (
          <img 
            src={mover.imageUrl} 
            alt={mover.cardName}
            className="w-10 h-14 object-cover rounded bg-gray-100"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = 'none';
            }}
          />
        ) : (
          <div className="w-10 h-14 bg-gray-100 rounded flex items-center justify-center flex-shrink-0">
            <ShoppingCart className="w-4 h-4 text-gray-400" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="font-medium text-gray-900 text-sm truncate" data-testid="text-mover-name">
            {mover.cardName}
          </p>
          <p className="text-xs text-gray-400">
            Asking {formatPrice(mover.askingPrice)} · median {formatPrice(mover.medianAskingPrice)}
          </p>
          {mover.itemUrl && (
            <p className="text-xs text-blue-500 flex items-center gap-1">
              View on eBay <ExternalLink className="w-3 h-3" />
            </p>
          )}
        </div>
      </div>
      <span className="text-sm font-semibold ml-2 text-gray-700" title={isGainer ? 'Above the median asking price' : 'Below the median asking price'}>
        {percentFormatted}
      </span>
    </div>
  );
}

function ActiveListingCard({ sale }: { sale: ActiveListing }) {
  const handleClick = () => {
    if (sale.itemWebUrl) {
      window.open(sale.itemWebUrl, '_blank', 'noopener');
    }
  };

  return (
    <div 
      onClick={handleClick}
      className={`flex items-center gap-3 p-3 bg-gray-50 rounded-lg ${sale.itemWebUrl ? 'cursor-pointer hover:bg-gray-100' : ''}`}
    >
      {sale.imageUrl ? (
        <img 
          src={sale.imageUrl} 
          alt={sale.title}
          className="w-12 h-16 object-cover rounded bg-gray-200 flex-shrink-0"
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = 'none';
          }}
        />
      ) : (
        <div className="w-12 h-16 bg-gray-200 rounded flex items-center justify-center flex-shrink-0">
          <ShoppingCart className="w-5 h-5 text-gray-400" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="font-medium text-gray-900 text-sm truncate">{sale.title}</p>
        <p className="text-lg font-bold text-green-600">${sale.askingPrice.toFixed(2)}</p>
        <p className="text-xs text-gray-400">Asking price · active listing</p>
      </div>
      {sale.itemWebUrl && (
        <ExternalLink className="w-4 h-4 text-gray-400" />
      )}
    </div>
  );
}

function TopMoversModule({ marketData }: { marketData: MarketTrendsData }) {
  const [moverType, setMoverType] = useState<'gainers' | 'losers'>('gainers');

  const movers = moverType === 'gainers' ? marketData.aboveMedian : marketData.belowMedian;
  const displayMovers = movers.slice(0, 5);
  const hasMovers = displayMovers.length > 0;

  return (
    <Card className="bg-white shadow-sm border-0 rounded-xl">
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-gray-900 flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-gray-600" />
            Listings vs. Median
          </h3>
        </div>
        <p className="text-xs text-gray-500 -mt-2 mb-3">Current asking prices of individual listings compared with the median asking price of today's sample. Not price changes over time.</p>

        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setMoverType('gainers')}
            className={`flex-1 py-1.5 px-3 rounded-full text-xs font-medium transition-colors ${
              moverType === 'gainers' 
                ? 'bg-gray-800 text-white border border-gray-800' 
                : 'bg-gray-50 text-gray-500 border border-gray-200 hover:bg-gray-100'
            }`}
            data-testid="toggle-gainers"
          >
            Above median
          </button>
          <button
            onClick={() => setMoverType('losers')}
            className={`flex-1 py-1.5 px-3 rounded-full text-xs font-medium transition-colors ${
              moverType === 'losers' 
                ? 'bg-gray-800 text-white border border-gray-800' 
                : 'bg-gray-50 text-gray-500 border border-gray-200 hover:bg-gray-100'
            }`}
            data-testid="toggle-losers"
          >
            Below median
          </button>
        </div>

        <div>
          {hasMovers ? (
            <>
              {displayMovers.map((mover, idx) => (
                <MoverRow key={idx} mover={mover} isGainer={moverType === 'gainers'} />
              ))}
              <EpnDisclosure className="mt-3" />
            </>
          ) : (
            <div className="text-center py-8">
              <AlertCircle className="w-8 h-8 text-gray-300 mx-auto mb-2" />
              <p className="text-gray-500 text-sm">No listing comparison available</p>
              <p className="text-gray-400 text-xs mt-1">Not enough active listings were found right now</p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ActiveListingsModule({ marketData }: { marketData: MarketTrendsData }) {
  const sales = marketData.activeListings.slice(0, 6);
  const hasSales = sales.length > 0;

  return (
    <Card className="bg-white shadow-sm border-0 rounded-xl">
      <CardContent className="p-4">
        <h3 className="font-semibold text-gray-900 flex items-center gap-2 mb-4">
          <ShoppingCart className="h-4 w-4 text-gray-600" />
          Notable Active Listings
        </h3>

        {hasSales ? (
          <>
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))]">
              {sales.map((sale, idx) => (
                <ActiveListingCard key={idx} sale={sale} />
              ))}
            </div>
            <EpnDisclosure className="mt-3" />
          </>
        ) : (
          <div className="text-center py-8">
            <AlertCircle className="w-8 h-8 text-gray-300 mx-auto mb-2" />
            <p className="text-gray-500 text-sm">No active listings available right now</p>
            <p className="text-gray-400 text-xs mt-1">Please check back later</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function NotEnoughDataCard() {
  return (
    <Card className="bg-amber-50 border-amber-200">
      <CardContent className="p-6 text-center">
        <AlertCircle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h3 className="font-semibold text-gray-900 mb-2">Price History Not Available Yet</h3>
        <p className="text-gray-600 text-sm max-w-md mx-auto" data-testid="text-insufficient-history">
          {INSUFFICIENT_HISTORY_MESSAGE}
        </p>
      </CardContent>
    </Card>
  );
}

export default function MarketTrends() {
  const [timeRange, setTimeRange] = useState<TimeRange>('30d');
  
  const { data: rawData, isLoading, error } = useQuery<RawMarketData>({
    queryKey: ['/api/market-trends'],
    refetchInterval: 5 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-gray-100 to-gray-50 p-6">
        <div className="max-w-5xl mx-auto">
          <div className="animate-pulse space-y-6">
            <div className="h-10 bg-gray-200 rounded-lg w-72 mx-auto"></div>
            <div className="h-8 bg-gray-200 rounded-full w-56 mx-auto"></div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className="h-24 bg-gray-200 rounded-xl"></div>
              ))}
            </div>
            <div className="h-72 bg-gray-200 rounded-xl"></div>
            <div className="h-80 bg-gray-200 rounded-xl"></div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-gray-100 to-gray-50 p-6">
        <div className="max-w-5xl mx-auto">
          <Card className="bg-white border-red-200">
            <CardContent className="p-8 text-center">
              <p className="text-red-600 font-medium">Unable to load market trends</p>
              <p className="text-gray-500 mt-2">Please try again later</p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const marketData: MarketTrendsData = rawData 
    ? mapRawMarketDataToMarketTrendsData(rawData)
    : {
        trendData: [],
        aboveMedian: [],
        belowMedian: [],
        activeListings: [],
        highestAskingPrice: 0,
        lowestAskingPrice: 0,
        currentAvgAskingPrice: 0,
        currentMedianAskingPrice: 0,
        listingsSampled: 0,
        observedAt: null,
      };

  const filteredTrendData = comparablePoints(filterTrendDataByRange(marketData.trendData, timeRange));
  const hasData = hasEnoughData(filteredTrendData);
  const change = medianChange(filteredTrendData);
  const hasListings = marketData.listingsSampled > 0;
  const firstObs = filteredTrendData[0]?.date;
  const lastObs = filteredTrendData[filteredTrendData.length - 1]?.date;
  const observationRange = firstObs && lastObs
    ? `${formatObservationDate(firstObs)} – ${formatObservationDate(lastObs)}`
    : null;

  const chartLabels = formatChartLabels(filteredTrendData);
  const rechartsData = filteredTrendData.map((d, i) => ({
    label: chartLabels[i],
    medianPrice: d.medianPrice,
  }));

  const timeRangeLabel = timeRange === '30d' ? 'Last 30 Days' : timeRange === '60d' ? 'Last 60 Days' : 'Last 90 Days';

  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-100 to-gray-50 pb-20">
      <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-6">
        <div className="text-center mb-6">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-2" data-testid="page-title">
            Market Trends
          </h1>
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gray-100" data-testid="data-basis-label">
            <ShoppingCart className="h-4 w-4 text-gray-600" />
            <span className="font-semibold text-sm text-gray-700">Active eBay Listings · Asking Prices</span>
          </div>
          <p className="text-gray-500 text-sm mt-2 max-w-lg mx-auto">
            A daily sample of the newest Marvel trading card listings on eBay. Asking prices, not completed sales.
          </p>
        </div>

        <div className="flex justify-center mb-4">
          <Tabs value={timeRange} onValueChange={(v) => setTimeRange(v as TimeRange)}>
            <TabsList className="bg-white shadow-sm">
              <TabsTrigger value="30d" className="px-4" data-testid="range-30d">30 Days</TabsTrigger>
              <TabsTrigger value="60d" className="px-4" data-testid="range-60d">60 Days</TabsTrigger>
              <TabsTrigger value="90d" className="px-4" data-testid="range-90d">90 Days</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatTile 
            label="Median Asking Price" 
            value={hasListings && marketData.currentMedianAskingPrice > 0 ? `$${marketData.currentMedianAskingPrice.toFixed(2)}` : '—'}
            subtext={change.pct == null || !change.earlierRange || !change.laterRange
              ? 'Change unavailable'
              : `${change.pct >= 0 ? '+' : ''}${change.pct}% (${formatObservationDate(change.laterRange.from)}–${formatObservationDate(change.laterRange.to)} vs ${formatObservationDate(change.earlierRange.from)}–${formatObservationDate(change.earlierRange.to)})`}
            icon={DollarSign}
          />
          <StatTile 
            label="Listings Sampled" 
            value={hasListings ? marketData.listingsSampled.toLocaleString() : '—'}
            subtext="Active eBay listings now"
            icon={BarChart3}
          />
          <StatTile 
            label="Highest Asking" 
            value={hasListings ? `$${marketData.highestAskingPrice.toFixed(2)}` : '—'}
            subtext="Active listings now"
            icon={ArrowUp}
          />
          <StatTile 
            label="Lowest Asking" 
            value={hasListings ? `$${marketData.lowestAskingPrice.toFixed(2)}` : '—'}
            subtext="Active listings now"
            icon={ArrowDown}
          />
        </div>

        {!hasData ? (
          <NotEnoughDataCard />
        ) : (
          <>
            <Card className="bg-white shadow-sm border-0 rounded-xl">
              <CardContent className="p-4">
                <h3 className="font-semibold text-gray-900 mb-1">Median Asking Price - {timeRangeLabel}</h3>
                <p className="text-xs text-gray-500 mb-4" data-testid="text-observation-range">
                  {filteredTrendData.length} daily samples{observationRange ? `, ${observationRange}` : ''}. Each point is the median asking price of that day's listing sample; days without a sample are left out.
                </p>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={rechartsData} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                      <defs>
                        <linearGradient id="priceGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#dc2626" stopOpacity={0.15} />
                          <stop offset="100%" stopColor="#dc2626" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#6b7280', fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        tick={{ fill: '#6b7280', fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v: number) => `$${v.toFixed(2)}`}
                        width={60}
                      />
                      <RechartsTooltip
                        contentStyle={{
                          backgroundColor: 'rgba(0, 0, 0, 0.85)',
                          border: '1px solid #dc2626',
                          borderRadius: 8,
                          padding: '8px 12px',
                          color: '#fff',
                          fontSize: 13,
                        }}
                        labelStyle={{ color: '#fff' }}
                        formatter={(value: number) => [`$${value.toFixed(2)}`, 'Median asking price']}
                      />
                      <Area
                        type="monotone"
                        dataKey="medianPrice"
                        stroke="#dc2626"
                        strokeWidth={2.5}
                        fill="url(#priceGradient)"
                        dot={{ fill: '#dc2626', stroke: '#fff', strokeWidth: 2, r: 3 }}
                        activeDot={{ fill: '#dc2626', stroke: '#fff', strokeWidth: 2, r: 5 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <TopMoversModule marketData={marketData} />
          <ActiveListingsModule marketData={marketData} />
        </div>

        <Card className="bg-white shadow-sm border-0 rounded-xl">
          <CardContent className="p-4">
            <CollectionValueList title="Your top cards" preview />
          </CardContent>
        </Card>

        <Card className="bg-gray-50 border-0">
          <CardContent className="p-4 text-center">
            <p className="text-xs text-gray-400">
              Prices are asking prices from active eBay listings, not completed sales.
              {marketData.observedAt && <> Checked {new Date(marketData.observedAt).toLocaleString()}.</>}
              <br />
              {filteredTrendData.length} daily price snapshots available for this period{observationRange ? ` (${observationRange})` : ''}.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
