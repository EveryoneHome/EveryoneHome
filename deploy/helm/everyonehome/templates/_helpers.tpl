{{- define "eh.name" -}}{{ .Chart.Name }}{{- end -}}
{{- define "eh.fullname" -}}{{ printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}{{- end -}}
{{- define "eh.labels" -}}
app.kubernetes.io/name: {{ include "eh.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}
{{- define "eh.selector" -}}
app.kubernetes.io/name: {{ include "eh.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
