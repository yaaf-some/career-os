// Tiny iOS shell: hands control to the Rust staticlib (winit runs UIApplicationMain).
extern void main_rs(void);

int main(int argc, char *argv[]) {
    main_rs();
    return 0;
}
