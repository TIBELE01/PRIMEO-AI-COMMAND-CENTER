// @primeo/ui — design system Primeo (composants React sans logique métier).
export { Alert } from "./components/alert";
export { Avatar, initialsOf } from "./components/avatar";
export { Badge, StatusDot } from "./components/badge";
export { Breadcrumb, type BreadcrumbItem } from "./components/breadcrumb";
export {
  Button,
  buttonClasses,
  Spinner,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
} from "./components/button";
export { CARD_LIFT, Card, CardBody, CardFooter, CardHeader } from "./components/card";
export {
  AreaChart,
  BarMeter,
  ChartLegend,
  ColumnChart,
  DonutChart,
  DualLineChart,
  compactAxisValue,
  type ChartLegendItem,
  type ChartSegment,
  type LineSeries,
} from "./components/charts";
export { Checkbox, type CheckboxProps } from "./components/checkbox";
export {
  DropdownMenu,
  MenuItem,
  MenuLabel,
  MenuLink,
  MenuSeparator,
  type MenuTriggerProps,
} from "./components/dropdown-menu";
export { Drawer } from "./components/drawer";
export { EmptyState } from "./components/empty-state";
export { Field, controlClasses, type FieldControlProps } from "./components/field";
export { Icon, iconNames, type IconName, type IconProps } from "./components/icons";
export { Modal } from "./components/modal";
export { PageHeader } from "./components/page-header";
export { Pagination, pageWindow } from "./components/pagination";
export { ProgressBar } from "./components/progress-bar";
export { ProgressRing } from "./components/progress-ring";
export { Select, type SelectProps } from "./components/select";
export { Skeleton, SkeletonText } from "./components/skeleton";
export { StatCard, type StatTone, type StatTrend } from "./components/stat-card";
export { Switch, type SwitchProps } from "./components/switch";
export {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "./components/table";
export { Tabs, type TabItem, type TabsProps } from "./components/tabs";
export { TextField, type TextFieldProps } from "./components/text-field";
export { Textarea, type TextareaProps } from "./components/textarea";
export { ToastProvider, useToast, type ToastOptions, type ToastTone } from "./components/toast";
export { brandColors, colorTokens, type ColorToken, type Tone } from "./design-system/tokens";
export { cx } from "./utilities";
