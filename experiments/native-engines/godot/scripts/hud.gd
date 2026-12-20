extends CanvasLayer
## Measurement overlay and dynamic 3D resolution.
## - Shows engine, renderer, time to first frame, frame time p50/p95, 3D scale, draws.
## - Publishes the same numbers as window.wlStats on the web, for automated runs.
## - Adjusts the 3D render scale to hold frame time, starting from the screen density.
## - With "-- --shot-dir=DIR --shot-frames=A,B" it saves JPEGs at those frames and quits
##   (used by CI to look at the scene).

const TARGET_MS := 17.5

var _label: Label
var _times := PackedFloat32Array()
var _frames := 0
var _first_frame_ms := -1.0
var _boot_ms := -1.0
var _scale := 1.0
var _scale_min := 0.5
var _scale_max := 1.0
var _since_adjust := 0.0
var _since_label := 0.0
var _p50 := 0.0
var _p95 := 0.0
var _shot_dir := ""
var _shot_frames: Array[int] = []
var _web := OS.has_feature("web")
var _mobile := false


func _ready() -> void:
	_label = Label.new()
	_label.position = Vector2(10, 10)
	_label.add_theme_font_size_override("font_size", 12)
	_label.add_theme_color_override("font_color", Color(1.0, 0.93, 0.84, 0.92))
	_label.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.7))
	_label.add_theme_constant_override("shadow_offset_x", 1)
	_label.add_theme_constant_override("shadow_offset_y", 1)
	_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_label)

	_mobile = OS.has_feature("mobile") or OS.has_feature("web_ios") or OS.has_feature("web_android")
	if _web:
		_mobile = _mobile or bool(JavaScriptBridge.eval("navigator.maxTouchPoints > 1", true))
		var boot = JavaScriptBridge.eval("window.wlBoot || 0", true)
		_boot_ms = float(boot) if boot != null else 0.0
	# Render about 1.6 device pixels per CSS pixel at most: a DPR-3 phone starts near
	# 0.55, a DPR-2 laptop near 0.8, a DPR-1 desktop at full size.
	var dpr := maxf(DisplayServer.screen_get_scale(), 1.0)
	_scale = clampf(1.6 / dpr, 0.4, 1.0)
	_scale_max = clampf(2.2 / dpr, 0.5, 1.0)
	_scale_min = clampf(_scale * 0.7, 0.35, 1.0)
	_apply_scale()

	for a in OS.get_cmdline_user_args():
		if a.begins_with("--shot-dir="):
			_shot_dir = a.trim_prefix("--shot-dir=")
		elif a.begins_with("--shot-frames="):
			for f in a.trim_prefix("--shot-frames=").split(","):
				_shot_frames.append(int(f))


func _apply_scale() -> void:
	var vp := get_viewport()
	vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR
	vp.scaling_3d_scale = _scale


func _process(delta: float) -> void:
	_frames += 1
	if _frames == 2 and _web:
		_first_frame_ms = float(JavaScriptBridge.eval("performance.now()", true))
	elif _frames == 2:
		_first_frame_ms = Time.get_ticks_msec()
	if _frames > 30:  # skip shader warm-up frames
		_times.append(delta * 1000.0)
		if _times.size() > 240:
			_times.remove_at(0)

	_since_adjust += delta
	_since_label += delta
	if _since_label >= 0.5 and _times.size() >= 20:
		_since_label = 0.0
		var s := _times.duplicate()
		s.sort()
		_p50 = s[int(s.size() * 0.5)]
		_p95 = s[mini(int(s.size() * 0.95), s.size() - 1)]
		_publish()
	if _since_adjust >= 1.0 and _times.size() >= 60 and _shot_dir == "":
		_since_adjust = 0.0
		if _p95 > TARGET_MS * 1.2 and _scale > _scale_min:
			_scale = maxf(_scale - 0.05, _scale_min)
			_apply_scale()
		elif _p95 < TARGET_MS * 0.8 and _scale < _scale_max:
			_scale = minf(_scale + 0.05, _scale_max)
			_apply_scale()

	if _shot_frames.has(_frames):
		_shoot()


func _publish() -> void:
	var draws := int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME))
	var prims := int(Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME))
	var mem_mb := Performance.get_monitor(Performance.MEMORY_STATIC) / 1048576.0
	var vmem_mb := Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED) / 1048576.0
	var lines := PackedStringArray([
		"Godot %s · %s" % [Engine.get_version_info().string, RenderingServer.get_current_rendering_method()],
		"first frame %.1f s · %d fps" % [_first_frame_ms / 1000.0, Engine.get_frames_per_second()],
		"frame p50 %.1f ms · p95 %.1f ms · 3D scale %.2f" % [_p50, _p95, _scale],
		"%d draws · %dk tris · %.0f MB heap · %.0f MB video" % [draws, prims / 1000, mem_mb, vmem_mb],
		"Stand-in models: no GLBs in the repo yet",
	])
	_label.text = "\n".join(lines)
	print("WL_DEV fps=%d p50=%.1f p95=%.1f draws=%d tris=%d heapMB=%.0f vramMB=%.0f scale=%.2f t=%.0f" % [
		Engine.get_frames_per_second(), _p50, _p95, draws, prims, mem_mb, vmem_mb, _scale,
		Time.get_ticks_msec() / 1000.0])
	if _shot_dir == "" and not _web and Time.get_ticks_msec() > 12000 and not FileAccess.file_exists("user://dev_shot.png"):
		get_viewport().get_texture().get_image().save_png("user://dev_shot.png")
	if _web:
		var stats := {
			"engine": Engine.get_version_info().string,
			"bootMs": _boot_ms,
			"firstFrameMs": _first_frame_ms,
			"frames": _frames,
			"p50": _p50,
			"p95": _p95,
			"scale": _scale,
			"draws": draws,
			"tris": prims,
			"heapMB": mem_mb,
			"videoMB": vmem_mb,
			"mobile": _mobile,
		}
		JavaScriptBridge.eval("window.wlStats = %s;" % JSON.stringify(stats), true)


func _shoot() -> void:
	_publish()
	var img := get_viewport().get_texture().get_image()
	var path := "%s/frame_%d.jpg" % [_shot_dir, _frames]
	var err := img.save_jpg(path, 0.82)
	print("WL_SHOT %s err=%d size=%dx%d" % [path, err, img.get_width(), img.get_height()])
	print("WL_STATS draws=%d tris=%d p50=%.1f p95=%.1f" % [
		int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)),
		int(Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)), _p50, _p95])
	if _frames >= _shot_frames.max():
		get_tree().quit()
