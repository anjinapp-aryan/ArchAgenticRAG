import { FC, useMemo } from "react";
import {
  Chart as ChartJS,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
  Title,
  Plugin,
  TooltipItem,
} from "chart.js";
import { Scatter } from "react-chartjs-2";
import { cn } from "@/lib/utils";
import {
  Vector,
  LowVectorVisualizationProps,
  ExtendedChartOptions,
  QueryLinksPluginOptions,
} from "@/app/experiment/types/chart";
import { CHART_THEME } from "@/app/experiment/constants/chart-theme";

// UMAP distorts distances, so the caller supplies the true top matches to link.
const queryLinksPlugin: Plugin<"scatter"> = {
  id: "queryLinks",
  afterDraw: (chart, _args, options: QueryLinksPluginOptions) => {
    const { ctx, scales } = chart;
    const queryDataset = chart.data.datasets[1];
    const vectorsDataset = chart.data.datasets[0];

    if (!queryDataset?.data[0]) {
      return;
    }

    const query = queryDataset.data[0] as Vector;
    const vectors = vectorsDataset.data as Vector[];
    const linkedPoints = options.indices
      .map((index) => vectors[index])
      .filter((point): point is Vector => Boolean(point));

    const startX = scales.x.getPixelForValue(query.x);
    const startY = scales.y.getPixelForValue(query.y);

    ctx.save();
    ctx.strokeStyle = CHART_THEME.link;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();

    linkedPoints.forEach((point) => {
      ctx.moveTo(startX, startY);
      ctx.lineTo(
        scales.x.getPixelForValue(point.x),
        scales.y.getPixelForValue(point.y)
      );
    });

    ctx.stroke();
    ctx.restore();
  },
};

// Register the plugin
ChartJS.register(
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
  Title,
  queryLinksPlugin
);

const LowVectorVisualization: FC<LowVectorVisualizationProps> = ({
  data,
  query,
  title = "Vector Map",
  datasetLabel = "Vectors",
  queryLabel = "Query",
  className,
  onPointClick,
  linkedIndices = [],
}) => {
  const chartData = useMemo(() => {
    const datasets = [
      {
        label: datasetLabel,
        data: data.map((point) => ({
          x: point.x,
          y: point.y,
          title: point.title,
          details: point.details,
        })),
        backgroundColor: CHART_THEME.chunk,
        pointRadius: 6,
        pointHoverRadius: 8,
      },
    ];

    if (query) {
      datasets.push({
        label: queryLabel,
        data: [
          {
            x: query.x,
            y: query.y,
            title: query.title,
            details: query.details,
          },
        ],
        backgroundColor: CHART_THEME.query,
        pointRadius: 8,
        pointHoverRadius: 10,
      });
    }

    return { datasets };
  }, [data, query, datasetLabel, queryLabel]);

  const options: ExtendedChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    onClick: (_event, elements) => {
      const dataPoint = elements.find((element) => element.datasetIndex === 0);
      if (!dataPoint || !onPointClick) {
        return;
      }
      onPointClick(dataPoint.index);
    },
    onHover: (event, elements) => {
      const canvas = event.native?.target;
      if (!(canvas instanceof HTMLElement)) {
        return;
      }
      const isOverDataPoint =
        Boolean(onPointClick) &&
        elements.some((element) => element.datasetIndex === 0);
      canvas.style.cursor = isOverDataPoint ? "pointer" : "default";
    },
    plugins: {
      legend: {
        position: "top" as const,
        labels: { color: CHART_THEME.text, font: { size: 12 } },
      },
      // Title renders outside the canvas so it aligns with sibling headings.
      title: {
        display: false,
      },
      tooltip: {
        backgroundColor: CHART_THEME.tooltipBackground,
        titleColor: CHART_THEME.tooltipText,
        bodyColor: CHART_THEME.tooltipText,
        borderColor: CHART_THEME.tooltipBorder,
        borderWidth: 1,
        bodyFont: { size: 12 },
        callbacks: {
          label: (context: TooltipItem<"scatter">) => {
            const point = context.raw as Vector;
            const lines: string[] = [];

            if (point.title) {
              lines.push(point.title);
            }

            lines.push(`(x: ${context.parsed.x}, y: ${context.parsed.y})`);

            if (point.details?.length) {
              lines.push(...point.details);
            }

            return lines;
          },
        },
      },
      queryLinks: {
        indices: linkedIndices,
      },
    },
    scales: {
      x: {
        grid: {
          display: true,
          color: CHART_THEME.grid,
        },
        ticks: { color: CHART_THEME.text, font: { size: 12 } },
        title: {
          display: true,
          text: "UMAP 1",
          color: CHART_THEME.text,
          font: { size: 12 },
        },
      },
      y: {
        grid: {
          display: true,
          color: CHART_THEME.grid,
        },
        ticks: { color: CHART_THEME.text, font: { size: 12 } },
        title: {
          display: true,
          text: "UMAP 2",
          color: CHART_THEME.text,
          font: { size: 12 },
        },
      },
    },
  };

  return (
    <div
      className={cn("relative rounded-md border bg-background p-3", className)}
    >
      <Scatter
        options={options}
        data={chartData}
        role="img"
        aria-label={`${title} scatter plot`}
      />
    </div>
  );
};

export default LowVectorVisualization;
