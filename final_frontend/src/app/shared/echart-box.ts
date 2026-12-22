import { Component, DestroyRef, ElementRef, effect, inject, input, viewChild } from '@angular/core';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

@Component({
  selector: 'app-echart-box',
  template: `<div #host class="w-full min-w-0 overflow-hidden" [style.height.px]="height()"></div>`,
})
export class EchartBox {
  readonly option = input.required<EChartsCoreOption>();
  readonly height = input(280);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private readonly destroyRef = inject(DestroyRef);
  private chart: EChartsType | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor() {
    const onResize = () => this.chart?.resize();
    window.addEventListener('orientationchange', onResize);

    effect(() => {
      const opt = this.option();
      const el = this.host().nativeElement;
      if (!this.chart) {
        this.chart = echarts.init(el, undefined, { renderer: 'canvas' });
        this.resizeObserver = new ResizeObserver(() => this.chart?.resize());
        this.resizeObserver.observe(el);
      }
      this.chart.setOption(opt, { notMerge: true });
    });

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('orientationchange', onResize);
      this.resizeObserver?.disconnect();
      this.chart?.dispose();
      this.chart = null;
    });
  }
}
